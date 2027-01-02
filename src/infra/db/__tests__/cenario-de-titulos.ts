// Cenário dos testes de banco das migrations 06 titulos e 06b titulos_protecoes (S4.2, docs/04
// P11, D51): empresa com usuário, pessoa, categoria analítica e conta, e linhas de titulos,
// parcelas e titulo_rateios. Por padrão grava como dono (ignora o RLS, mas não os gatilhos); com um
// executor (conexão de comoApp), grava como zflow_app. Os gatilhos só deixam nascer título aberto
// ou aguardando_aprovacao e parcela aberta sem baixa: os outros estados se alcançam por UPDATE,
// como o ExecutorDeTransicao faz (baixarParcela, levarTituloA, cancelarTitulo). Desde a 07b
// aprovacoes_protecoes (S5.2), o título em aprovação tem sempre a solicitação que conta a mesma
// história: estes apoios gravam o ciclo real (regra, solicitação, decisão de outra pessoa, título).
// Desde a 07c aprovacoes_edicao_sensivel (S5.4b), título aprovado ou em aprovação não recebe parcela nem
// rateio: o cenário nasce aberto, é completado e só então vai a aguardando_aprovacao (levarTituloA).
// Desde a 08b titulos_sob_baixa (S6.2b), o título grava com parcelas e rateio que somam o total, num COMMIT
// só, e a baixa passa pelo livro (cenario-de-baixas.ts).
import { randomUUID } from 'node:crypto';
import {
  comoDonoEmTransacao,
  criarEmpresa,
  criarUsuario,
  dono,
  type Executor,
  inserirAnalitica,
  inserirConta,
  inserirPessoa,
} from './cenario-de-cadastros.js';
import {
  decidirPendente,
  inserirDispensa,
  inserirSolicitacao,
  mudarSolicitacao,
  pendenteDe,
  type RegraDoCenario,
  regraComAprovador,
  type UltimaSolicitacao,
  ultimaSolicitacao,
} from './cenario-de-aprovacoes.js';
import { baixarTodas, estornarTodas } from './cenario-de-baixas.js';

export { baixarParcela } from './cenario-de-baixas.js';

/** O que um título precisa existir antes: empresa, criador, pessoa, categoria e conta. */
export interface EmpresaDeTitulos {
  readonly organizacaoId: string;
  readonly usuarioId: string;
  readonly pessoaId: string;
  readonly categoriaId: string;
  readonly contaId: string;
}

export { criarUsuario };

export async function criarEmpresaDeTitulos(): Promise<EmpresaDeTitulos> {
  const organizacaoId = await criarEmpresa();
  return {
    organizacaoId,
    usuarioId: await criarUsuario(),
    pessoaId: await inserirPessoa({ organizacaoId, ehFornecedor: true }),
    categoriaId: await inserirAnalitica({ organizacaoId }),
    contaId: await inserirConta({ organizacaoId }),
  };
}

export interface NovoTitulo {
  readonly id?: string;
  readonly organizacaoId: string;
  readonly pessoaId: string;
  readonly criadoPor: string;
  readonly tipo?: string;
  readonly descricao?: string;
  readonly documentoNumero?: string | null;
  readonly linhaDigitavel?: string | null;
  readonly competencia?: string;
  readonly valorTotal?: string;
  readonly status?: string;
  readonly aprovadoEm?: string | null;
  readonly canceladoMotivo?: string | null;
  readonly versao?: number;
  /** Só o sistema cria título já com editores (migration 10: o gerado por recorrência). */
  readonly editoresSensiveis?: readonly string[];
  /** Só para aguardando_aprovacao: a regra da solicitação (padrão: uma nova, com outro aprovador). */
  readonly regra?: RegraDoCenario;
  /** Padrão: uma, do valor total. Numeradas na ordem, a partir de 1. */
  readonly parcelas?: readonly ParcelaDoTitulo[];
  /** Padrão: uma linha do valor total em `categoriaId` (ou na 1ª analítica ativa da empresa). */
  readonly rateio?: readonly LinhaDoTitulo[];
  readonly categoriaId?: string;
}

const PADRAO_DO_TITULO = {
  tipo: 'pagar',
  descricao: 'Aluguel',
  documentoNumero: null,
  linhaDigitavel: null,
  competencia: '2026-12-01',
  valorTotal: '100.00',
  status: 'aberto',
  aprovadoEm: null,
  canceladoMotivo: null,
  versao: 1,
  editoresSensiveis: [],
} as const;

/** Só a linha de titulos: assim, o COMMIT recusa. */
async function inserirSoOTitulo(dados: NovoTitulo, executor: Executor = dono): Promise<string> {
  const id = dados.id ?? randomUUID();
  const t = { ...PADRAO_DO_TITULO, ...dados };
  await executor.query(
    `insert into titulos (id, organizacao_id, tipo, pessoa_id, descricao, documento_numero, linha_digitavel,
                          competencia, valor_total, status, criado_por, aprovado_em, cancelado_motivo, versao,
                          editores_sensiveis)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      id,
      t.organizacaoId,
      t.tipo,
      t.pessoaId,
      t.descricao,
      t.documentoNumero,
      t.linhaDigitavel,
      t.competencia,
      t.valorTotal,
      t.status,
      t.criadoPor,
      t.aprovadoEm,
      t.canceladoMotivo,
      t.versao,
      t.editoresSensiveis,
    ],
  );
  return id;
}

/** Uma analítica ativa da empresa; sem nenhuma, cria. */
async function categoriaDa(organizacaoId: string, executor: Executor): Promise<string> {
  const { rows } = await executor.query<{ id: string }>(
    `select id from categorias where organizacao_id = $1 and analitica and ativo order by id limit 1`,
    [organizacaoId],
  );
  return rows[0]?.id ?? inserirAnalitica({ organizacaoId });
}

export interface TituloCompleto {
  readonly id: string;
  readonly parcelas: readonly string[];
  readonly rateios: readonly string[];
}

/** O que o título novo precisa para as partes dele: o id e o valor total já resolvidos. */
interface Gravando {
  readonly dados: NovoTitulo;
  readonly tituloId: string;
  readonly valorTotal: string;
}

async function gravarParcelas(g: Gravando, executor: Executor): Promise<string[]> {
  const ids: string[] = [];
  for (const [indice, parcela] of (g.dados.parcelas ?? [{ valor: g.valorTotal }]).entries()) {
    const { organizacaoId } = g.dados;
    const linha = { numero: indice + 1, ...parcela, organizacaoId, tituloId: g.tituloId };
    ids.push(await inserirParcela(linha, executor));
  }
  return ids;
}

async function gravarRateio(g: Gravando, executor: Executor): Promise<string[]> {
  const { organizacaoId } = g.dados;
  const padrao = g.dados.categoriaId ?? (await categoriaDa(organizacaoId, executor));
  const ids: string[] = [];
  for (const linha of g.dados.rateio ?? [{ valor: g.valorTotal }]) {
    const base = { categoriaId: padrao, ...linha, organizacaoId, tituloId: g.tituloId };
    ids.push(await inserirRateio(base, executor));
  }
  return ids;
}

/**
 * Título → parcelas → rateio, na transação de quem chama. Um aguardando_aprovacao assim ainda precisa da
 * solicitação no mesmo COMMIT (07b).
 */
export async function inserirSemSolicitacao(dados: NovoTitulo, executor: Executor): Promise<TituloCompleto> {
  const valorTotal = dados.valorTotal ?? PADRAO_DO_TITULO.valorTotal;
  const tituloId = await inserirSoOTitulo(dados, executor);
  const g = { dados, tituloId, valorTotal };
  const parcelas = await gravarParcelas(g, executor);
  return { id: tituloId, parcelas, rateios: await gravarRateio(g, executor) };
}

async function gravarCompleto(dados: NovoTitulo, executor: Executor): Promise<TituloCompleto> {
  const gravado = await inserirSemSolicitacao(dados, executor);
  if (dados.status !== 'aguardando_aprovacao') return gravado;
  const { organizacaoId } = dados;
  const regra = dados.regra ?? (await regraComAprovador(organizacaoId, executor));
  await inserirSolicitacao({ organizacaoId, tituloId: gravado.id, regra }, executor);
  return gravado;
}

/** Tudo num COMMIT só (um executor recebido já está dentro de uma transação). */
export async function inserirTituloCompleto(
  dados: NovoTitulo,
  executor: Executor = dono,
): Promise<TituloCompleto> {
  if (executor !== dono) return gravarCompleto(dados, executor);
  let gravado: TituloCompleto | undefined;
  await comoDonoEmTransacao(async (conexao) => {
    gravado = await gravarCompleto(dados, conexao);
  });
  if (gravado === undefined) throw new Error('título do cenário não gravado');
  return gravado;
}

/** Como `inserirTituloCompleto`, para quem só precisa do id do título. */
export async function inserirTitulo(dados: NovoTitulo, executor: Executor = dono): Promise<string> {
  return (await inserirTituloCompleto(dados, executor)).id;
}

const baseDoTitulo = (empresa: EmpresaDeTitulos): NovoTitulo => ({
  organizacaoId: empresa.organizacaoId,
  pessoaId: empresa.pessoaId,
  criadoPor: empresa.usuarioId,
  categoriaId: empresa.categoriaId,
});

/** Título padrão (aberto, R$ 100,00, uma parcela e uma linha de rateio) da empresa do cenário. */
export async function inserirTituloDa(
  empresa: EmpresaDeTitulos,
  dados: Partial<NovoTitulo> = {},
  executor: Executor = dono,
): Promise<string> {
  return inserirTitulo({ ...baseDoTitulo(empresa), ...dados }, executor);
}

/** O mesmo título padrão, devolvendo também os ids das parcelas e do rateio. */
export async function completoDa(
  empresa: EmpresaDeTitulos,
  dados: Partial<NovoTitulo> = {},
  executor: Executor = dono,
): Promise<TituloCompleto> {
  return inserirTituloCompleto({ ...baseDoTitulo(empresa), ...dados }, executor);
}

export interface NovaParcela {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly numero?: number;
  readonly valor?: string;
  readonly vencimento?: string;
  readonly dataProgramada?: string | null;
  readonly contaPrevistaId?: string | null;
  readonly valorBaixado?: string;
  readonly status?: string;
  readonly multaPct?: string;
  readonly jurosMesPct?: string;
  readonly descontoValor?: string;
  readonly descontoAte?: string | null;
  readonly versao?: number;
}

export type ParcelaDoTitulo = Omit<NovaParcela, 'organizacaoId' | 'tituloId'>;

const PADRAO_DA_PARCELA = {
  numero: 1,
  valor: '100.00',
  vencimento: '2026-12-10',
  dataProgramada: null,
  contaPrevistaId: null,
  valorBaixado: '0.00',
  status: 'aberta',
  multaPct: '0',
  jurosMesPct: '0',
  descontoValor: '0.00',
  descontoAte: null,
  versao: 1,
} as const;

/** Só a linha: fora de uma transação que ajuste o total, o COMMIT recusa. */
export async function inserirParcela(dados: NovaParcela, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  const p = { ...PADRAO_DA_PARCELA, ...dados };
  await executor.query(
    `insert into parcelas (id, organizacao_id, titulo_id, numero, valor, vencimento, data_programada,
                           conta_prevista_id, valor_baixado, status, multa_pct, juros_mes_pct,
                           desconto_valor, desconto_ate, versao)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      id,
      p.organizacaoId,
      p.tituloId,
      p.numero,
      p.valor,
      p.vencimento,
      p.dataProgramada,
      p.contaPrevistaId,
      p.valorBaixado,
      p.status,
      p.multaPct,
      p.jurosMesPct,
      p.descontoValor,
      p.descontoAte,
      p.versao,
    ],
  );
  return id;
}

export interface NovoRateio {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly categoriaId: string;
  readonly centroCustoId?: string | null;
  readonly valor?: string;
  readonly percentual?: string | null;
}

export type LinhaDoTitulo = Omit<NovoRateio, 'organizacaoId' | 'tituloId' | 'categoriaId'> & {
  readonly categoriaId?: string;
};

/** Só a linha: fora de uma transação que ajuste o total, o COMMIT recusa. */
export async function inserirRateio(dados: NovoRateio, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  await executor.query(
    `insert into titulo_rateios (id, organizacao_id, titulo_id, categoria_id, centro_custo_id, valor, percentual)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      dados.organizacaoId,
      dados.tituloId,
      dados.categoriaId,
      dados.centroCustoId ?? null,
      dados.valor ?? '100.00',
      dados.percentual ?? null,
    ],
  );
  return id;
}

/** Linha digitável canônica de teste (o banco só confere o formato; os DVs são do domínio). */
export function linhaDeTeste(digitos = 47): string {
  const semente = randomUUID().replace(/\D/g, '');
  return semente.padEnd(digitos, '7').slice(0, digitos);
}

interface Ciclo {
  readonly id: string;
  readonly organizacaoId: string;
  readonly status: string;
  readonly aprovadoEm: Date | null;
  readonly ultima: UltimaSolicitacao | null;
}

async function cicloDo(id: string, executor: Executor): Promise<Ciclo> {
  const { rows } = await executor.query<Omit<Ciclo, 'ultima'>>(
    `select id, organizacao_id as "organizacaoId", status, aprovado_em as "aprovadoEm"
       from titulos where id = $1`,
    [id],
  );
  const [titulo] = rows;
  if (titulo === undefined) throw new Error('título do cenário não existe');
  return { ...titulo, ultima: await ultimaSolicitacao(id, executor) };
}

/** A próxima solicitação do título, com o motivo que combina com o histórico. */
export async function abrirProximaSolicitacao(tituloId: string, executor: Executor): Promise<void> {
  const { organizacaoId, ultima } = await cicloDo(tituloId, executor);
  await inserirSolicitacao(
    {
      organizacaoId,
      tituloId,
      regra: await regraComAprovador(organizacaoId, executor),
      numero: (ultima?.numero ?? 0) + 1,
      motivo: ultima?.status === 'rejeitada' ? 'reenvio' : 'alteracao',
    },
    executor,
  );
}

/**
 * Tirar a aprovação é edição sensível do usuário da sessão (07d, D64 n): nos apoios, o criador, que já não
 * decide. Quem usa põe o criador em app.usuario_id e passa em `$2` o aprovado_em novo.
 */
const EDITORES_AO_TIRAR_A_APROVACAO = `editores_sensiveis = case
  when aprovado_em is not null and $2::timestamptz is null then array[criado_por] else editores_sensiveis end`;

/** Quem ainda não está em aprovação passa por ela antes da decisão (sem subir a versão). */
async function garantirEmAprovacao(ciclo: Ciclo, executor: Executor): Promise<void> {
  if (ciclo.status === 'aguardando_aprovacao') return;
  await abrirProximaSolicitacao(ciclo.id, executor);
  await executor.query(
    `update titulos set status = 'aguardando_aprovacao', aprovado_em = $2, ${EDITORES_AO_TIRAR_A_APROVACAO}
      where id = $1`,
    [ciclo.id, null],
  );
}

async function decidirCiclo(
  ciclo: Ciclo,
  decisao: 'aprovar' | 'rejeitar',
  executor: Executor,
): Promise<void> {
  await garantirEmAprovacao(ciclo, executor);
  await decidirPendente(ciclo.id, decisao, executor);
}

/** O título abre sem aprovação: a pendente é dispensada (D60 d) ou o reenvio registra a dispensa (D61 f). */
async function dispensarCiclo(ciclo: Ciclo, executor: Executor): Promise<void> {
  if (ciclo.status === 'aguardando_aprovacao') {
    const pendente = await pendenteDe(ciclo.id, executor);
    await mudarSolicitacao(pendente.id, `status = 'dispensada'`, executor);
  }
  if (ciclo.status === 'rejeitado') {
    const numero = (ciclo.ultima?.numero ?? 0) + 1;
    await inserirDispensa({ organizacaoId: ciclo.organizacaoId, tituloId: ciclo.id, numero }, executor);
  }
}

/** Reabrir o liquidado é estornar as baixas (a aprovação que ele tinha fica). */
async function reabrir(ciclo: Ciclo, executor: Executor): Promise<void> {
  if (ciclo.status === 'liquidado') await estornarTodas(ciclo.id, executor);
}

type Preparo = (ciclo: Ciclo, executor: Executor) => Promise<void>;

/** O que a aprovação ou a baixa grava antes do UPDATE do título; os outros destinos não têm nada a gravar. */
const PREPAROS: Readonly<Record<string, Preparo>> = {
  aguardando_aprovacao: garantirEmAprovacao,
  rejeitado: async (ciclo, executor) => decidirCiclo(ciclo, 'rejeitar', executor),
  aberto: async (ciclo, executor) => {
    await dispensarCiclo(ciclo, executor);
    await reabrir(ciclo, executor);
  },
  liquidado: async (ciclo, executor) => baixarTodas(ciclo.id, executor),
  aberto_aprovado: async (ciclo, executor) => {
    await reabrir(ciclo, executor);
    // Reabrir o que já foi aprovado não é outra aprovação.
    if (ciclo.aprovadoEm === null) await decidirCiclo(ciclo, 'aprovar', executor);
  },
};

/**
 * Leva o título ao estado, como dono, pelo ciclo real da aprovação: solicitação → decisão de outra
 * pessoa → título, num COMMIT só; `liquidado` baixa todas as parcelas. A versão do título sobe 1 por
 * chamada, qualquer que seja o caminho.
 */
export async function levarTituloA(
  id: string,
  status: string,
  aprovadoEm: string | null = null,
): Promise<void> {
  const destino = status === 'aberto' && aprovadoEm !== null ? 'aberto_aprovado' : status;
  await comoDonoEmTransacao(async (conexao) => {
    await conexao.query(
      `select set_config('app.usuario_id', criado_por::text, true) from titulos where id = $1`,
      [id],
    );
    await PREPAROS[destino]?.(await cicloDo(id, conexao), conexao);
    await conexao.query(
      `update titulos set status = $3, aprovado_em = $2, ${EDITORES_AO_TIRAR_A_APROVACAO},
                          versao = versao + 1, updated_at = now()
        where id = $1`,
      [id, aprovadoEm, status],
    );
  });
}

/**
 * Cancela o título, as parcelas abertas e a solicitação pendente dele, num COMMIT só (S4.7, S5.2). O
 * título vem antes: parcela de título sob aprovação não é cancelada sozinha (07c, S5.4b).
 */
export async function cancelarTitulo(id: string, motivo = 'Lançado em duplicidade'): Promise<void> {
  await comoDonoEmTransacao(async (conexao) => {
    await conexao.query(`update titulos set status = 'cancelado', cancelado_motivo = $2 where id = $1`, [
      id,
      motivo,
    ]);
    await conexao.query(
      `update parcelas set status = 'cancelada' where titulo_id = $1 and status = 'aberta'`,
      [id],
    );
    await conexao.query(
      `update solicitacoes_aprovacao set status = 'cancelada', versao = versao + 1, updated_at = now()
        where titulo_id = $1 and status = 'pendente'`,
      [id],
    );
  });
}
