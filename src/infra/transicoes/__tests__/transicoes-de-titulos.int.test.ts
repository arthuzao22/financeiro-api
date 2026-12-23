// S4.2 · EstadoRepository e ExecutorDeTransicao contra as tabelas reais titulos e parcelas (docs/04
// P11, nota da lista fechada; D50 e, D51; RN-05, RN-08, RN-13): colunas extras da lista gravadas no
// mesmo UPDATE (string decimal → numeric exato, Date → timestamptz, null), trava otimista (status +
// versão), isolamento entre empresas pelo RLS, CHECKs (titulos_aprovado_em_ck, parcelas_situacao_ck),
// gatilhos de proteção (cancelado é final, 42501) e coluna fora da lista recusada antes do SQL.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { capturarAppErrorAssincrono } from '../../../domain/estados/__tests__/capturar-app-error.js';
import { maquinaDaSolicitacaoDeAprovacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type { MaquinaDeEstados } from '../../../domain/estados/maquina-de-estados.js';
import type { Origem } from '../../../domain/estados/tipos.js';
import {
  maquinaDaParcela,
  type AcaoDaParcela,
  type StatusDaParcela,
} from '../../../domain/titulos/parcela.maquina.js';
import {
  maquinaDoTitulo,
  type AcaoDoTitulo,
  type StatusDoTitulo,
} from '../../../domain/titulos/titulo.maquina.js';
import type { ContextoDoTitulo } from '../../../domain/titulos/sem-baixas.guard.js';
import { ErroConflito, ErroNaoEncontrado } from '../../../shared/errors/index.js';
import { Auditor } from '../../auditoria/auditor.js';
import { Banco, type Tx } from '../../db/banco.js';
import { Prisma } from '../../db/generated/client.js';
import {
  criarMembro,
  inserirRegra,
  pendenteDe,
  porPessoas,
} from '../../db/__tests__/cenario-de-aprovacoes.js';
import { dono, encerrarPools, type Executor } from '../../db/__tests__/cenario-de-cadastros.js';
import { lancarAte, tituloDaParcelaAcompanha } from '../../db/__tests__/cenario-de-baixas.js';
import {
  baixarParcela,
  cancelarTitulo,
  completoDa,
  criarEmpresaDeTitulos,
  type EmpresaDeTitulos,
  inserirTituloDa,
  levarTituloA,
} from '../../db/__tests__/cenario-de-titulos.js';
import { OutboxPublisher } from '../../outbox/outbox-publisher.js';
import { EstadoRepository } from '../estado.repository.js';
import { ExecutorDeTransicao } from '../executor-de-transicao.js';
import type { MudancaDeStatus, MudancaDoAlvo } from '../portas.js';
import type { CamposExtras } from '../tabelas-com-estado.js';
import { TABELAS_COM_ESTADO, type TabelaComEstado } from '../tabelas-com-estado.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');
const estados = new EstadoRepository(TABELAS_COM_ESTADO);
const executor = new ExecutorDeTransicao(estados, new Auditor(), new OutboxPublisher());

afterAll(async () => {
  await banco.encerrar();
  await encerrarPools();
});

const APROVADO_EM = new Date('2026-12-16T12:00:00.000Z');

/** Como o Prisma 7 com o adapter-pg entrega o erro do Postgres (P2010 no SQL cru). */
const ErroDoAdapter = z.object({
  meta: z.object({ driverAdapterError: z.object({ cause: z.object({ originalCode: z.string() }) }) }),
});

function sqlstate(erro: unknown): string | null {
  const lido = ErroDoAdapter.safeParse(erro);
  return lido.success ? lido.data.meta.driverAdapterError.cause.originalCode : null;
}

async function rejeicaoDe(operacao: Promise<unknown>): Promise<unknown> {
  return operacao.then(
    () => {
      throw new Error('deveria ter rejeitado');
    },
    (erro: unknown) => erro,
  );
}

async function comSqlstate(operacao: Promise<unknown>, codigo: string, trecho?: RegExp): Promise<void> {
  const erro = await rejeicaoDe(operacao);
  expect(sqlstate(erro)).toBe(codigo);
  if (trecho === undefined) return;
  expect(erro instanceof Error ? erro.message : '').toMatch(trecho);
}

const atorDa = (empresa: EmpresaDeTitulos): { organizacaoId: string; usuarioId: string } => ({
  organizacaoId: empresa.organizacaoId,
  usuarioId: empresa.usuarioId,
});

interface Transicao<E extends string, A extends string, C> {
  readonly maquina: MaquinaDeEstados<E, A, C>;
  readonly tabela: TabelaComEstado;
  readonly id: string;
  readonly acao: A;
  readonly contexto: C;
  readonly origem?: Origem;
  readonly versao?: number;
  readonly justificativa?: string;
  readonly campos?: CamposExtras;
}

/** O executor dos cenários sobre a transação do Prisma. */
function executorSobre(tx: Tx): Executor {
  return {
    query: async (texto, valores = []) => {
      // Prisma.sql separa texto e valores: "$1" pode repetir, cada marcador leva o seu valor.
      const usados = [...texto.matchAll(/\$(\d+)/g)].map(([, n]) => valores[Number(n) - 1]);
      const rows = await tx.$queryRaw<never[]>(Prisma.sql(texto.split(/\$\d+/), ...usados));
      return { rows, rowCount: rows.length, command: '', oid: 0, fields: [] };
    },
  };
}

/**
 * A parcela com o resto da baixa, como as S6.4 e S6.7 farão: com valor_baixado entre os campos, o livro vem
 * antes (08c: valor_baixado só cai depois do estorno) e o título acompanha no mesmo COMMIT (08b).
 */
async function comOLivro<T>(
  tx: Tx,
  { parcelaId, campos }: { readonly parcelaId: string; readonly campos: CamposExtras },
  mudarParcela: () => Promise<T>,
): Promise<T> {
  const baixado = campos.valor_baixado;
  // Parcela de outra empresa: o RLS a esconde, e quem recusa é a transição.
  const visivel = (await tx.parcela.count({ where: { id: parcelaId } })) > 0;
  if (typeof baixado !== 'string' || !visivel) return mudarParcela();
  await lancarAte(parcelaId, baixado, executorSobre(tx));
  const resultado = await mudarParcela();
  await tituloDaParcelaAcompanha(parcelaId, executorSobre(tx));
  return resultado;
}

/** Uma transição dentro de uma transação já aberta (para juntar várias no mesmo COMMIT). */
async function executarEm<E extends string, A extends string, C>(
  tx: Tx,
  empresa: EmpresaDeTitulos,
  t: Transicao<E, A, C>,
): Promise<{ de: E; para: E; versao: number }> {
  return executor.executar(tx, {
    maquina: t.maquina,
    alvo: { tabela: t.tabela, id: t.id },
    acao: t.acao,
    contexto: t.contexto,
    ator: { usuarioId: empresa.usuarioId, pode: () => true },
    origem: t.origem ?? 'sistema',
    ...(t.versao === undefined ? {} : { versao: t.versao }),
    ...(t.justificativa === undefined ? {} : { justificativa: t.justificativa }),
    ...(t.campos === undefined ? {} : { campos: t.campos }),
  });
}

async function transicionar<E extends string, A extends string, C>(
  empresa: EmpresaDeTitulos,
  t: Transicao<E, A, C>,
): Promise<{ de: E; para: E; versao: number }> {
  return banco.comTenant(atorDa(empresa), async (tx: Tx) =>
    comOLivro(tx, { parcelaId: t.id, campos: t.campos ?? {} }, async () => executarEm(tx, empresa, t)),
  );
}

/** A linha de uma empresa e, se o cliente informou, a versão que ele leu. */
interface Linha {
  readonly empresa: EmpresaDeTitulos;
  readonly id: string;
  readonly versao?: number;
}

const naParcela = (
  { empresa, id, versao }: Linha,
  acao: AcaoDaParcela,
  campos?: CamposExtras,
): Promise<{ de: StatusDaParcela; para: StatusDaParcela; versao: number }> =>
  transicionar(empresa, {
    maquina: maquinaDaParcela,
    tabela: 'parcelas',
    id,
    acao,
    contexto: null,
    ...(campos === undefined ? {} : { campos }),
    ...(versao === undefined ? {} : { versao }),
  });

const noTitulo = (
  { empresa, id }: Linha,
  acao: AcaoDoTitulo,
  extra: Partial<Transicao<StatusDoTitulo, AcaoDoTitulo, ContextoDoTitulo>> = {},
): Promise<{ de: StatusDoTitulo; para: StatusDoTitulo; versao: number }> =>
  transicionar(empresa, {
    maquina: maquinaDoTitulo,
    tabela: 'titulos',
    id,
    acao,
    contexto: { temBaixas: false },
    ...extra,
  });

/**
 * Cancela o título e a parcela dele na mesma transação, como o service da S4.7 faz: desde a
 * migration titulos_cancelamento (D57), o gatilho adiável recusa no COMMIT título cancelado com
 * parcela não cancelada. A parcela vai pela origem `sistema`, como no service (a máquina da
 * parcela não aceita `painel` no cancelar). Devolve o resultado da transição do título.
 */
const cancelarComParcela = (
  { empresa, tituloId, parcelaId }: ComParcela,
  extra: Partial<Transicao<StatusDoTitulo, AcaoDoTitulo, ContextoDoTitulo>> = {},
): Promise<{ de: StatusDoTitulo; para: StatusDoTitulo; versao: number }> =>
  banco.comTenant(atorDa(empresa), async (tx: Tx) => {
    const resultado = await executarEm(tx, empresa, {
      maquina: maquinaDoTitulo,
      tabela: 'titulos',
      id: tituloId,
      acao: 'cancelar',
      contexto: { temBaixas: false },
      ...extra,
    });
    await executarEm(tx, empresa, {
      maquina: maquinaDaParcela,
      tabela: 'parcelas',
      id: parcelaId,
      acao: 'cancelar',
      contexto: null,
      origem: 'sistema',
    });
    return resultado;
  });

/** O motivo de uma promessa recusada, sem `any`. */
const motivoDa = (recusa: PromiseRejectedResult): unknown => {
  const motivo: unknown = recusa.reason;
  return motivo;
};

/** UPDATE direto do repositório (sem a máquina nem a leitura do executor), na empresa dada. */
async function mudarDireto(
  empresa: EmpresaDeTitulos,
  alvo: { readonly tabela: 'titulos' | 'parcelas'; readonly id: string },
  mudanca: MudancaDeStatus,
): Promise<void> {
  await banco.comTenant(atorDa(empresa), async (tx) => {
    await comOLivro(tx, { parcelaId: alvo.id, campos: mudanca.campos }, async () =>
      estados.mudarStatus(tx, alvo, mudanca),
    );
  });
}

async function parcela(id: string): Promise<{ status: string; valor_baixado: string; versao: number }> {
  const { rows } = await dono.query<{ status: string; valor_baixado: string; versao: number }>(
    `select status, valor_baixado::text as valor_baixado, versao from parcelas where id = $1`,
    [id],
  );
  const [linha] = rows;
  if (linha === undefined) throw new Error('parcela sumiu');
  return linha;
}

interface LinhaDoTitulo {
  status: string;
  aprovado_em: Date | null;
  cancelado_motivo: string | null;
  valor_total: string;
  versao: number;
}

async function titulo(id: string): Promise<LinhaDoTitulo> {
  const { rows } = await dono.query<LinhaDoTitulo>(
    `select status, aprovado_em, cancelado_motivo, valor_total::text as valor_total, versao
       from titulos where id = $1`,
    [id],
  );
  const [linha] = rows;
  if (linha === undefined) throw new Error('título sumiu');
  return linha;
}

async function auditoriasDe(entidadeId: string): Promise<Record<string, unknown>[]> {
  const { rows } = await dono.query<Record<string, unknown>>(
    `select acao, antes, depois from auditoria_logs where entidade_id = $1 order by id`,
    [entidadeId],
  );
  return rows;
}

async function eventosDe(agregadoId: string): Promise<Record<string, unknown>[]> {
  const { rows } = await dono.query<Record<string, unknown>>(
    `select tipo, payload from eventos_outbox where agregado_id = $1 order by id`,
    [agregadoId],
  );
  return rows;
}

interface ComParcela {
  readonly empresa: EmpresaDeTitulos;
  readonly tituloId: string;
  readonly parcelaId: string;
}

/** Empresa com um título aberto de R$ 100,00 e uma parcela aberta de R$ 100,00. */
async function cenarioComParcela(): Promise<ComParcela> {
  const empresa = await criarEmpresaDeTitulos();
  const { id: tituloId, parcelas } = await completoDa(empresa);
  return { empresa, tituloId, parcelaId: parcelas[0] ?? '' };
}

describe('parcelas: valor_baixado anda junto com o status (RN-13, parcelas_situacao_ck)', () => {
  it('baixar_parcial grava parcial + valor_baixado exato (string decimal → numeric) e soma 1 à versão', async () => {
    const { empresa, parcelaId } = await cenarioComParcela();

    const resultado = await naParcela({ empresa, id: parcelaId, versao: 1 }, 'baixar_parcial', {
      valor_baixado: '33.33',
    });

    expect(resultado).toEqual({ de: 'aberta', para: 'parcial', versao: 2 });
    expect(await parcela(parcelaId)).toEqual({ status: 'parcial', valor_baixado: '33.33', versao: 2 });
  });

  it('centavo de borda: 0.01 e 99.99 ficam exatos (sem ponto flutuante)', async () => {
    const { empresa, parcelaId } = await cenarioComParcela();

    await naParcela({ empresa, id: parcelaId }, 'baixar_parcial', { valor_baixado: '0.01' });
    expect(await parcela(parcelaId)).toMatchObject({ status: 'parcial', valor_baixado: '0.01' });
    await naParcela({ empresa, id: parcelaId }, 'baixar_parcial', { valor_baixado: '99.99' });
    expect(await parcela(parcelaId)).toEqual({ status: 'parcial', valor_baixado: '99.99', versao: 3 });
  });

  it('parcial → liquidar (valor cheio) → estornar_para_aberta (zero): versões 2, 3, 4; auditoria e outbox de cada passo', async () => {
    const { empresa, parcelaId } = await cenarioComParcela();

    await naParcela({ empresa, id: parcelaId }, 'baixar_parcial', { valor_baixado: '40.00' });
    const liquidada = await naParcela({ empresa, id: parcelaId, versao: 2 }, 'liquidar', {
      valor_baixado: '100.00',
    });
    expect(liquidada).toEqual({ de: 'parcial', para: 'liquidada', versao: 3 });
    expect(await parcela(parcelaId)).toEqual({ status: 'liquidada', valor_baixado: '100.00', versao: 3 });

    const estornada = await naParcela({ empresa, id: parcelaId, versao: 3 }, 'estornar_para_aberta', {
      valor_baixado: '0.00',
    });
    expect(estornada).toEqual({ de: 'liquidada', para: 'aberta', versao: 4 });
    expect(await parcela(parcelaId)).toEqual({ status: 'aberta', valor_baixado: '0.00', versao: 4 });

    expect(await auditoriasDe(parcelaId)).toEqual([
      {
        acao: 'parcela.baixar_parcial',
        antes: { status: 'aberta', versao: 1 },
        depois: { status: 'parcial', versao: 2, origem: 'sistema', valor_baixado: '40.00' },
      },
      {
        acao: 'parcela.liquidar',
        antes: { status: 'parcial', versao: 2 },
        depois: { status: 'liquidada', versao: 3, origem: 'sistema', valor_baixado: '100.00' },
      },
      {
        acao: 'parcela.estornar_para_aberta',
        antes: { status: 'liquidada', versao: 3 },
        depois: { status: 'aberta', versao: 4, origem: 'sistema', valor_baixado: '0.00' },
      },
    ]);
    expect((await eventosDe(parcelaId)).map((e) => e.payload)).toEqual([
      { acao: 'baixar_parcial', de: 'aberta', para: 'parcial' },
      { acao: 'liquidar', de: 'parcial', para: 'liquidada' },
      { acao: 'estornar_para_aberta', de: 'liquidada', para: 'aberta' },
    ]);
  });

  it('status sem o valor_baixado coerente → 23514 e nada muda (nem auditoria nem evento)', async () => {
    const { empresa, parcelaId } = await cenarioComParcela();

    // baixar_parcial com o valor cheio: parcial exige 0 < baixado < valor.
    await comSqlstate(
      naParcela({ empresa, id: parcelaId }, 'baixar_parcial', { valor_baixado: '100.00' }),
      '23514',
      /parcelas_situacao_ck/,
    );
    // liquidar sem gravar valor_baixado: liquidada exige baixado = valor.
    await comSqlstate(naParcela({ empresa, id: parcelaId }, 'liquidar'), '23514', /parcelas_situacao_ck/);

    expect(await parcela(parcelaId)).toEqual({ status: 'aberta', valor_baixado: '0.00', versao: 1 });
    expect(await auditoriasDe(parcelaId)).toEqual([]);
    expect(await eventosDe(parcelaId)).toEqual([]);
  });
});

describe('trava otimista (status + versão) contra a linha real', () => {
  it('versão lida pelo cliente já superada → 409 estado_alterado, sem efeito', async () => {
    const { empresa, parcelaId } = await cenarioComParcela();
    await naParcela({ empresa, id: parcelaId, versao: 1 }, 'baixar_parcial', { valor_baixado: '10.00' });

    const erro = await capturarAppErrorAssincrono(() =>
      naParcela({ empresa, id: parcelaId, versao: 1 }, 'baixar_parcial', { valor_baixado: '20.00' }),
    );

    expect(erro).toBeInstanceOf(ErroConflito);
    expect(erro.status).toBe(409);
    expect(erro.codigo).toBe('estado_alterado');
    expect(await parcela(parcelaId)).toEqual({ status: 'parcial', valor_baixado: '10.00', versao: 2 });
  });

  it('dois UPDATEs com a mesma versão lida: um passa, o outro dá 409 estado_alterado (sem perder baixa)', async () => {
    const { empresa, parcelaId } = await cenarioComParcela();
    const mudar = (valor: string): Promise<void> =>
      mudarDireto(
        empresa,
        { tabela: 'parcelas', id: parcelaId },
        { de: 'aberta', para: 'parcial', versao: 1, campos: { valor_baixado: valor } },
      );

    const resultados = await Promise.allSettled([mudar('30.00'), mudar('70.00')]);

    const passaram = resultados.filter((r) => r.status === 'fulfilled');
    const recusadas: unknown[] = resultados.flatMap((r) => (r.status === 'rejected' ? [motivoDa(r)] : []));
    expect(passaram).toHaveLength(1);
    expect(recusadas).toHaveLength(1);
    expect(recusadas[0]).toBeInstanceOf(ErroConflito);
    expect(recusadas[0]).toMatchObject({ codigo: 'estado_alterado', detalhes: { de: 'aberta', versao: 1 } });
    const final = await parcela(parcelaId);
    expect(final.versao).toBe(2);
    expect(final.status).toBe('parcial');
    expect(['30.00', '70.00']).toContain(final.valor_baixado);
  });

  it('status lido diferente do atual (mesma versão) → 409 estado_alterado', async () => {
    const { empresa, tituloId } = await cenarioComParcela();

    const erro = await capturarAppErrorAssincrono(() =>
      mudarDireto(
        empresa,
        { tabela: 'titulos', id: tituloId },
        { de: 'aguardando_aprovacao', para: 'aberto', versao: 1, campos: {} },
      ),
    );

    expect(erro).toBeInstanceOf(ErroConflito);
    expect(await titulo(tituloId)).toMatchObject({ status: 'aberto', versao: 1 });
  });
});

describe('isolamento entre empresas (RLS)', () => {
  it('empresa A transicionando título ou parcela de B → 404, sem efeito em B', async () => {
    const deB = await cenarioComParcela();
    const empresaA = await criarEmpresaDeTitulos();

    const naParcelaDeB = await capturarAppErrorAssincrono(() =>
      naParcela({ empresa: empresaA, id: deB.parcelaId }, 'baixar_parcial', { valor_baixado: '50.00' }),
    );
    const noTituloDeB = await capturarAppErrorAssincrono(() =>
      noTitulo({ empresa: empresaA, id: deB.tituloId }, 'cancelar', {
        origem: 'painel',
        justificativa: 'Tentativa de outra empresa',
        campos: { cancelado_motivo: 'Tentativa de outra empresa' },
      }),
    );

    expect(naParcelaDeB).toBeInstanceOf(ErroNaoEncontrado);
    expect(naParcelaDeB.status).toBe(404);
    expect(naParcelaDeB.detalhes).toEqual({ recurso: 'parcelas' });
    expect(noTituloDeB).toBeInstanceOf(ErroNaoEncontrado);
    expect(noTituloDeB.detalhes).toEqual({ recurso: 'titulos' });
    expect(await parcela(deB.parcelaId)).toEqual({ status: 'aberta', valor_baixado: '0.00', versao: 1 });
    expect(await titulo(deB.tituloId)).toMatchObject({ status: 'aberto', cancelado_motivo: null, versao: 1 });
    expect(await auditoriasDe(deB.parcelaId)).toEqual([]);
    expect(await auditoriasDe(deB.tituloId)).toEqual([]);
  });

  it('UPDATE direto do repositório na linha de B (sem ler antes): o RLS esconde, 0 linhas → 409, sem efeito', async () => {
    const deB = await cenarioComParcela();
    const empresaA = await criarEmpresaDeTitulos();

    const erro = await capturarAppErrorAssincrono(() =>
      mudarDireto(
        empresaA,
        { tabela: 'parcelas', id: deB.parcelaId },
        { de: 'aberta', para: 'liquidada', versao: 1, campos: { valor_baixado: '100.00' } },
      ),
    );

    expect(erro).toBeInstanceOf(ErroConflito);
    expect(await parcela(deB.parcelaId)).toEqual({ status: 'aberta', valor_baixado: '0.00', versao: 1 });
  });
});

/** A aprovação da pessoa no nível 1, na transação dela. */
async function gravarAprovacao(tx: Tx, aprovador: EmpresaDeTitulos, solicitacaoId: string): Promise<void> {
  await tx.$executeRaw`
    insert into aprovacao_decisoes (id, organizacao_id, solicitacao_id, nivel, usuario_id, decisao)
    values (${randomUUID()}::uuid, ${aprovador.organizacaoId}::uuid, ${solicitacaoId}::uuid, 1,
            ${aprovador.usuarioId}::uuid, 'aprovar')`;
}

/**
 * O aprovador decide e a solicitação encerra `aprovada`, pelo executor, na transação dele (RN-08);
 * falta o título abrir, no mesmo COMMIT (07b aprovacoes_protecoes, S5.2).
 */
async function aprovarSolicitacao(tx: Tx, aprovador: EmpresaDeTitulos, solicitacaoId: string): Promise<void> {
  await gravarAprovacao(tx, aprovador, solicitacaoId);
  await executarEm(tx, aprovador, {
    maquina: maquinaDaSolicitacaoDeAprovacao,
    tabela: 'solicitacoes_aprovacao',
    id: solicitacaoId,
    acao: 'aprovar',
    contexto: null,
    origem: 'painel',
  });
}

/** `voltar_para_aprovacao` como a edição sensível fará (D60 c): a solicitação nova antes do título. */
async function voltarParaAprovacao(
  { empresa, id }: Linha,
  extra: Partial<Transicao<StatusDoTitulo, AcaoDoTitulo, ContextoDoTitulo>> = {},
): Promise<{ de: StatusDoTitulo; para: StatusDoTitulo; versao: number }> {
  return banco.comTenant(atorDa(empresa), async (tx) => {
    await tx.$executeRaw`
      insert into solicitacoes_aprovacao (id, organizacao_id, titulo_id, numero, regra_id, regra_snapshot,
                                          motivo, nivel_atual, status)
      select ${randomUUID()}::uuid, organizacao_id, titulo_id, numero + 1, regra_id, regra_snapshot,
             'alteracao', 1, 'pendente'
        from solicitacoes_aprovacao where titulo_id = ${id}::uuid order by numero desc limit 1`;
    return executarEm(tx, empresa, {
      maquina: maquinaDoTitulo,
      tabela: 'titulos',
      id,
      acao: 'voltar_para_aprovacao',
      contexto: { temBaixas: false },
      ...extra,
    });
  });
}

describe('títulos: aprovado_em (titulos_aprovado_em_ck, P-07, RN-08)', () => {
  it('aprovar grava aberto + aprovado_em (Date → timestamptz) e a auditoria leva o ISO', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const tituloId = await inserirTituloDa(empresa, { status: 'aguardando_aprovacao' });

    const pendente = await pendenteDe(tituloId);
    const aprovador = { ...empresa, usuarioId: pendente.aprovadorId };

    const resultado = await banco.comTenant(atorDa(aprovador), async (tx) => {
      await aprovarSolicitacao(tx, aprovador, pendente.id);
      return executarEm(tx, aprovador, {
        maquina: maquinaDoTitulo,
        tabela: 'titulos',
        id: tituloId,
        acao: 'aprovar',
        contexto: { temBaixas: false },
        campos: { aprovado_em: APROVADO_EM },
      });
    });

    expect(resultado).toEqual({ de: 'aguardando_aprovacao', para: 'aberto', versao: 2 });
    const linha = await titulo(tituloId);
    expect(linha).toMatchObject({ status: 'aberto', versao: 2 });
    expect(linha.aprovado_em?.toISOString()).toBe(APROVADO_EM.toISOString());
    expect(await auditoriasDe(tituloId)).toEqual([
      {
        acao: 'titulo.aprovar',
        antes: { status: 'aguardando_aprovacao', versao: 1 },
        depois: { status: 'aberto', versao: 2, origem: 'sistema', aprovado_em: APROVADO_EM.toISOString() },
      },
    ]);
  });

  it('voltar_para_aprovacao sem zerar aprovado_em → 23514 titulos_aprovado_em_ck, sem efeito', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const tituloId = await inserirTituloDa(empresa);
    await levarTituloA(tituloId, 'aberto', APROVADO_EM.toISOString());

    await comSqlstate(voltarParaAprovacao({ empresa, id: tituloId }), '23514', /titulos_aprovado_em_ck/);

    const linha = await titulo(tituloId);
    expect(linha).toMatchObject({ status: 'aberto', versao: 2 });
    expect(linha.aprovado_em?.toISOString()).toBe(APROVADO_EM.toISOString());
    expect(await auditoriasDe(tituloId)).toEqual([]);
  });

  it('D60 c: voltar_para_aprovacao sem solicitação pendente → 42501, sem efeito', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const tituloId = await inserirTituloDa(empresa);
    await levarTituloA(tituloId, 'aberto', APROVADO_EM.toISOString());

    await comSqlstate(
      noTitulo({ empresa, id: tituloId }, 'voltar_para_aprovacao', { campos: { aprovado_em: null } }),
      '42501',
      /título só volta à aprovação com uma solicitação pendente/,
    );

    expect(await titulo(tituloId)).toMatchObject({ status: 'aberto', versao: 2 });
    expect(await auditoriasDe(tituloId)).toEqual([]);
  });

  it('D64 n: voltar_para_aprovacao com aprovado_em: null, sem registrar o editor → 42501, sem efeito', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const tituloId = await inserirTituloDa(empresa);
    await levarTituloA(tituloId, 'aberto', APROVADO_EM.toISOString());

    await comSqlstate(
      voltarParaAprovacao({ empresa, id: tituloId }, { campos: { aprovado_em: null } }),
      '42501',
      /tirar a aprovação exige registrar o editor/,
    );

    const linha = await titulo(tituloId);
    expect(linha).toMatchObject({ status: 'aberto', versao: 2 });
    expect(linha.aprovado_em?.toISOString()).toBe(APROVADO_EM.toISOString());
    expect(await auditoriasDe(tituloId)).toEqual([]);
  });

  it('D64 n: a edição zera a aprovação com o editor; depois, voltar_para_aprovacao passa', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const tituloId = await inserirTituloDa(empresa);
    await levarTituloA(tituloId, 'aberto', APROVADO_EM.toISOString());
    await banco.comTenant(
      atorDa(empresa),
      async (tx) => tx.$executeRaw`
        update titulos set aprovado_em = null, editores_sensiveis = array[${empresa.usuarioId}::uuid],
                           versao = versao + 1
         where id = ${tituloId}::uuid`,
    );

    const resultado = await voltarParaAprovacao({ empresa, id: tituloId }, { versao: 3 });

    expect(resultado).toEqual({ de: 'aberto', para: 'aguardando_aprovacao', versao: 4 });
    expect(await titulo(tituloId)).toMatchObject({
      status: 'aguardando_aprovacao',
      aprovado_em: null,
      versao: 4,
    });
    expect(await auditoriasDe(tituloId)).toMatchObject([
      { acao: 'titulo.voltar_para_aprovacao', depois: { status: 'aguardando_aprovacao' } },
    ]);
  });
});

describe('títulos: cancelar e cancelado é final (RN-05, gatilhos 42501)', () => {
  it('cancelar grava cancelado + cancelado_motivo e a justificativa vai para a auditoria', async () => {
    const cenario = await cenarioComParcela();
    const { tituloId, parcelaId } = cenario;

    const resultado = await cancelarComParcela(cenario, {
      origem: 'painel',
      versao: 1,
      justificativa: 'Lançado em duplicidade',
      campos: { cancelado_motivo: 'Lançado em duplicidade' },
    });

    expect(resultado).toEqual({ de: 'aberto', para: 'cancelado', versao: 2 });
    expect(await titulo(tituloId)).toMatchObject({
      status: 'cancelado',
      cancelado_motivo: 'Lançado em duplicidade',
      valor_total: '100.00',
      versao: 2,
    });
    expect(await parcela(parcelaId)).toEqual({ status: 'cancelada', valor_baixado: '0.00', versao: 2 });
    expect(await auditoriasDe(tituloId)).toEqual([
      {
        acao: 'titulo.cancelar',
        antes: { status: 'aberto', versao: 1 },
        depois: {
          status: 'cancelado',
          versao: 2,
          origem: 'painel',
          justificativa: 'Lançado em duplicidade',
          cancelado_motivo: 'Lançado em duplicidade',
        },
      },
    ]);
  });

  it('cancelar sem cancelado_motivo → 23514 titulos_cancelado_motivo_ck, sem efeito', async () => {
    const { empresa, tituloId } = await cenarioComParcela();

    await comSqlstate(
      noTitulo({ empresa, id: tituloId }, 'cancelar', {
        origem: 'painel',
        justificativa: 'Lançado em duplicidade',
      }),
      '23514',
      /titulos_cancelado_motivo_ck/,
    );
    expect(await titulo(tituloId)).toMatchObject({ status: 'aberto', cancelado_motivo: null, versao: 1 });
  });

  it('título cancelado não muda: UPDATE do repositório para qualquer estado → 42501 do gatilho', async () => {
    const cenario = await cenarioComParcela();
    const { empresa, tituloId } = cenario;
    await cancelarComParcela(cenario, {
      origem: 'painel',
      justificativa: 'Lançado em duplicidade',
      campos: { cancelado_motivo: 'Lançado em duplicidade' },
    });
    const mudar = (para: string, campos: CamposExtras): Promise<void> =>
      mudarDireto(empresa, { tabela: 'titulos', id: tituloId }, { de: 'cancelado', para, versao: 2, campos });

    await comSqlstate(mudar('aberto', { cancelado_motivo: null }), '42501', /cancelado não muda/);
    await comSqlstate(
      mudar('cancelado', { cancelado_motivo: 'Outro motivo' }),
      '42501',
      /cancelado não muda/,
    );
    expect(await titulo(tituloId)).toMatchObject({
      status: 'cancelado',
      cancelado_motivo: 'Lançado em duplicidade',
      versao: 2,
    });
  });

  it('pelo executor, a máquina recusa antes do banco (cancelado é final) e nada muda', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const tituloId = await inserirTituloDa(empresa);
    await cancelarTitulo(tituloId);

    await expect(noTitulo({ empresa, id: tituloId }, 'reenviar', { origem: 'painel' })).rejects.toThrow();
    expect(await titulo(tituloId)).toMatchObject({ status: 'cancelado', versao: 1 });
    expect(await auditoriasDe(tituloId)).toEqual([]);
  });

  it('parcela cancelada não muda: UPDATE do repositório → 42501 do gatilho', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const { parcelas } = await completoDa(empresa, { parcelas: [{ valor: '40.00' }, { valor: '60.00' }] });
    const [parcelaId = '', outra = ''] = parcelas;
    await banco.comTenant(atorDa(empresa), async (tx) => {
      await executarEm(tx, empresa, {
        maquina: maquinaDaParcela,
        tabela: 'parcelas',
        id: parcelaId,
        acao: 'cancelar',
        contexto: null,
      });
      await tx.$executeRaw`update parcelas set valor = 100 where id = ${outra}::uuid`;
    });
    expect(await parcela(parcelaId)).toEqual({ status: 'cancelada', valor_baixado: '0.00', versao: 2 });

    await comSqlstate(
      mudarDireto(
        empresa,
        { tabela: 'parcelas', id: parcelaId },
        { de: 'cancelada', para: 'aberta', versao: 2, campos: {} },
      ),
      '42501',
      /parcela cancelada não muda/,
    );
    expect(await parcela(parcelaId)).toEqual({ status: 'cancelada', valor_baixado: '0.00', versao: 2 });
  });
});

describe('lista fechada de colunas (TABELAS_COM_ESTADO)', () => {
  it('coluna fora da lista (valor_total, criado_por) → recusada pelo repositório antes do SQL, sem efeito', async () => {
    const { empresa, tituloId, parcelaId } = await cenarioComParcela();

    await expect(
      noTitulo({ empresa, id: tituloId }, 'voltar_para_aprovacao', { campos: { valor_total: '1.00' } }),
    ).rejects.toThrow(/fora da lista fechada: valor_total/);
    await expect(
      noTitulo({ empresa, id: tituloId }, 'voltar_para_aprovacao', { campos: { criado_por: randomUUID() } }),
    ).rejects.toThrow(/fora da lista fechada: criado_por/);
    // A coluna de uma tabela não vale na outra.
    await expect(
      naParcela({ empresa, id: parcelaId }, 'baixar_parcial', { aprovado_em: APROVADO_EM }),
    ).rejects.toThrow(/fora da lista fechada: aprovado_em/);

    expect(await titulo(tituloId)).toMatchObject({ status: 'aberto', valor_total: '100.00', versao: 1 });
    expect(await parcela(parcelaId)).toEqual({ status: 'aberta', valor_baixado: '0.00', versao: 1 });
    expect(await auditoriasDe(tituloId)).toEqual([]);
  });

  it('P12: a solicitação aceita nivel_atual (avancar_nivel) e recusa outra coluna (motivo)', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const { organizacaoId } = empresa;
    const [ana, bia] = [await criarMembro(organizacaoId), await criarMembro(organizacaoId)];
    const regra = await inserirRegra({
      organizacaoId,
      niveis: [porPessoas(1, 1, [ana]), porPessoas(2, 1, [bia])],
    });
    const { id } = await pendenteDe(
      await inserirTituloDa(empresa, { status: 'aguardando_aprovacao', regra }),
    );
    const comoAna = { ...empresa, usuarioId: ana };
    const avancar = (campos: CamposExtras): Promise<unknown> =>
      banco.comTenant(atorDa(comoAna), async (tx) => {
        await gravarAprovacao(tx, comoAna, id);
        return executarEm(tx, comoAna, {
          maquina: maquinaDaSolicitacaoDeAprovacao,
          tabela: 'solicitacoes_aprovacao',
          id,
          acao: 'avancar_nivel',
          contexto: null,
          origem: 'painel',
          campos,
        });
      });

    await expect(avancar({ nivel_atual: 2, motivo: 'reenvio' })).rejects.toThrow(
      /fora da lista fechada: motivo/,
    );
    expect(await auditoriasDe(id)).toEqual([]);

    expect(await avancar({ nivel_atual: 2 })).toEqual({ de: 'pendente', para: 'pendente', versao: 2 });
    const { rows } = await dono.query(
      `select status, nivel_atual, motivo, versao from solicitacoes_aprovacao where id = $1`,
      [id],
    );
    expect(rows).toEqual([{ status: 'pendente', nivel_atual: 2, motivo: 'criacao', versao: 2 }]);
    expect(await auditoriasDe(id)).toMatchObject([
      { acao: 'aprovacao.avancar_nivel', depois: { nivel_atual: 2, versao: 2 } },
    ]);
  });

  it('coluna reservada (versao, organizacao_id) → recusada, sem efeito', async () => {
    const { empresa, parcelaId } = await cenarioComParcela();

    await expect(naParcela({ empresa, id: parcelaId }, 'cancelar', { versao: 99 })).rejects.toThrow(
      /Coluna reservada.*versao/,
    );
    await expect(
      naParcela({ empresa, id: parcelaId }, 'cancelar', { organizacao_id: randomUUID() }),
    ).rejects.toThrow(/Coluna reservada.*organizacao_id/);
    expect(await parcela(parcelaId)).toEqual({ status: 'aberta', valor_baixado: '0.00', versao: 1 });
  });
});

describe('cenário do helper (baixarParcela) coerente com o executor', () => {
  it('parcela baixada pelo helper segue a máquina: estornar_para_parcial pelo executor', async () => {
    const { empresa, parcelaId } = await cenarioComParcela();
    await baixarParcela(parcelaId, '100.00');

    const resultado = await naParcela({ empresa, id: parcelaId, versao: 2 }, 'estornar_para_parcial', {
      valor_baixado: '25.50',
    });

    expect(resultado).toEqual({ de: 'liquidada', para: 'parcial', versao: 3 });
    expect(await parcela(parcelaId)).toEqual({ status: 'parcial', valor_baixado: '25.50', versao: 3 });
  });
});

describe('executarEmLote contra parcelas reais (S4.5)', () => {
  const requisicao = { ip: '203.0.113.9', userAgent: 'vitest', requestId: 'req-lote' };

  /** Três das quatro parcelas de R$ 25,00 de um título. */
  async function tresParcelas(): Promise<{ empresa: EmpresaDeTitulos; ids: string[] }> {
    const empresa = await criarEmpresaDeTitulos();
    const { parcelas } = await completoDa(empresa, {
      parcelas: Array.from({ length: 4 }, () => ({ valor: '25.00' })),
    });
    return { empresa, ids: parcelas.slice(0, 3) };
  }

  /** Cancela em lote e deixa o total na parcela que ficou. */
  async function cancelarEmLote(
    empresa: EmpresaDeTitulos,
    alvos: readonly { readonly id: string; readonly versao?: number }[],
  ): Promise<unknown> {
    return banco.comTenant(atorDa(empresa), async (tx) => {
      const resultado = await executor.executarEmLote(tx, {
        maquina: maquinaDaParcela,
        tabela: 'parcelas',
        alvos,
        acao: 'cancelar',
        contexto: null,
        ator: { usuarioId: empresa.usuarioId, pode: () => true },
        origem: 'sistema',
        requisicao,
      });
      await tx.$executeRaw`update parcelas set valor = 100 where status = 'aberta'`;
      return resultado;
    });
  }

  async function semEfeito(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      expect(await parcela(id)).toMatchObject({ status: 'aberta', versao: 1 });
      expect([await auditoriasDe(id), await eventosDe(id)]).toEqual([[], []]);
    }
  }

  it('RN-18: cancela as três; cada uma com a sua auditoria (com a requisição) e o seu evento', async () => {
    const { empresa, ids } = await tresParcelas();

    const resultado = await cancelarEmLote(
      empresa,
      ids.map((id) => ({ id, versao: 1 })),
    );

    expect(resultado).toEqual(ids.map((id) => ({ id, de: 'aberta', para: 'cancelada', versao: 2 })));
    const { rows } = await dono.query<Record<string, unknown>>(
      `select entidade_id, organizacao_id, usuario_id, entidade_tipo, acao, antes, depois,
              host(ip) as ip, user_agent, request_id
         from auditoria_logs where entidade_id = any($1::uuid[]) order by id`,
      [ids],
    );
    expect(rows).toEqual(
      ids.map((id) => ({
        entidade_id: id,
        organizacao_id: empresa.organizacaoId,
        usuario_id: empresa.usuarioId,
        entidade_tipo: 'parcela',
        acao: 'parcela.cancelar',
        antes: { status: 'aberta', versao: 1 },
        depois: { status: 'cancelada', versao: 2, origem: 'sistema' },
        ip: '203.0.113.9',
        user_agent: 'vitest',
        request_id: 'req-lote',
      })),
    );
    for (const id of ids) {
      expect(await parcela(id)).toEqual({ status: 'cancelada', valor_baixado: '0.00', versao: 2 });
      expect(await eventosDe(id)).toEqual([
        { tipo: 'parcela.status_alterado', payload: { acao: 'cancelar', de: 'aberta', para: 'cancelada' } },
      ]);
    }
  });

  it('uma versão velha → 409 e nenhuma das três muda', async () => {
    const { empresa, ids } = await tresParcelas();
    const alvos = ids.map((id, i) => ({ id, versao: i === 2 ? 9 : 1 }));
    const erro = await capturarAppErrorAssincrono(() => cancelarEmLote(empresa, alvos));
    expect([erro.status, erro.codigo, erro.detalhes]).toEqual([409, 'estado_alterado', { versao: 1 }]);
    await semEfeito(ids);
  });

  it('trava otimista: UPDATE com uma versão superada ou alvo repetido → 409 e a transação desfaz', async () => {
    const { empresa, ids } = await tresParcelas();
    const [primeiro = '', segundo = ''] = ids;
    const aberta = (id: string, versao: number): MudancaDoAlvo => ({
      id,
      de: 'aberta',
      para: 'cancelada',
      versao,
    });
    const mudar = async (alvos: readonly MudancaDoAlvo[]): Promise<void> =>
      banco.comTenant(atorDa(empresa), async (tx) =>
        estados.mudarStatusEmLote(tx, 'parcelas', { alvos, campos: {} }),
      );
    for (const alvos of [
      [aberta(primeiro, 1), aberta(segundo, 2)],
      [aberta(primeiro, 1), aberta(primeiro, 1)],
    ]) {
      const erro = await capturarAppErrorAssincrono(() => mudar(alvos));
      expect([erro.status, erro.codigo]).toEqual([409, 'estado_alterado']);
    }
    await semEfeito(ids);
  });

  it('RLS: parcela de outra empresa no lote → 404 e nada muda nas duas', async () => {
    const { empresa, ids } = await tresParcelas();
    const outra = await tresParcelas();
    const misturados = [...ids, ...outra.ids.slice(0, 1)].map((id) => ({ id }));
    const erro = await capturarAppErrorAssincrono(() => cancelarEmLote(empresa, misturados));
    expect(erro.status).toBe(404);
    await semEfeito([...ids, ...outra.ids]);
  });
});
