import { expect } from 'vitest';
import { z } from 'zod';
import {
  decidir,
  inserirRegra,
  mudarSolicitacao,
  porPessoas,
  type RegraDoCenario,
  ultimaSolicitacao,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import {
  comoDonoEmTransacao,
  dono,
  type Executor,
  inserirAnalitica,
  inserirCategoria,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { entrar } from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro, type MembroDeTeste } from '../../equipe/__tests__/cenario-de-equipe.js';
import { cenaDaAlcada, type CenaDaAlcada } from './apoio-de-alcada.js';
import {
  type Cena,
  type CenaComTitulo,
  conferirInvariantes,
  criarNa,
  editar,
  gravadoDo,
  ler,
  manual,
  parcela,
  parcelaEm,
  percentual,
  type Recusa,
  recusada,
} from './apoio-de-edicao.js';
import { type Titulo, tituloDe } from './cenario-de-titulos.js';

/**
 * Apoio da edição com alçada (S5.4b; RN-10, D60, D61, D64), com a massa do finance-analyst: Caio cria,
 * Bia edita, R1 (≥ R$ 5.000,00: {Ana, Bia} e {Davi}) e R2 (≥ R$ 50.000,00: {Ana}, {Davi}, {Eva}). Os
 * títulos nascem pela rota; só a decisão é gravada por SQL (a rota chega na S5.5).
 */

export const T1 = '2027-01-02T10:00:00.000Z';
export const JUSTIFICATIVA = 'Fornecedor reviu o valor';
export const VENCIMENTO = '2027-04-10';

export interface CenaDaEdicao extends CenaDaAlcada {
  readonly bia: Cena;
  readonly biaId: string;
  readonly ana: string;
  readonly davi: MembroDeTeste;
  readonly r1: RegraDoCenario;
  readonly r2: RegraDoCenario;
  readonly marketing: string;
  /** Categoria analítica filha de Marketing. */
  readonly ads: string;
}

export async function cenaDaEdicao(): Promise<CenaDaEdicao> {
  const caio = await cenaDaAlcada();
  const organizacaoId = caio.ref.empresa;
  const bia = await criarMembro(organizacaoId, { papel: 'financeiro' });
  const davi = await criarMembro(organizacaoId, { papel: 'aprovador', extras: ['titulos.editar'] });
  const { usuarioId: ana } = await criarMembro(organizacaoId, { papel: 'aprovador' });
  const { usuarioId: eva } = await criarMembro(organizacaoId, { papel: 'aprovador' });
  const n1 = porPessoas(1, 1, [ana, bia.usuarioId]);
  const n2 = porPessoas(2, 1, [davi.usuarioId]);
  const tres = [porPessoas(1, 1, [ana]), n2, porPessoas(3, 1, [eva])];
  const marketing = await inserirCategoria({ organizacaoId });
  return {
    ...caio,
    bia: await cenaDe(caio, bia.email),
    biaId: bia.usuarioId,
    ana,
    davi,
    r1: await inserirRegra({ organizacaoId, nome: 'R1', valorMinimo: '5000.00', niveis: [n1, n2] }),
    r2: await inserirRegra({ organizacaoId, nome: 'R2', valorMinimo: '50000.00', niveis: tres }),
    marketing,
    ads: await inserirAnalitica({ organizacaoId, paiId: marketing }),
  };
}

/** A mesma cena, com outra pessoa logada. */
export async function cenaDe(cena: Cena, email: string): Promise<Cena> {
  return { app: cena.app, ref: { ...cena.ref, sessao: await entrar(cena.app, email) } };
}

/** O título de Caio: uma parcela em 10/04/2027, 100% Aluguel; `extra` troca campos. */
export async function lancado(cena: Cena, valor: string, extra: object = {}): Promise<Titulo> {
  return criarNa(cena, {
    tipo: 'pagar',
    pessoaId: cena.ref.pessoaId,
    descricao: 'Aluguel da loja',
    competencia: '2027-03',
    parcelamento: manual(parcela(valor, VENCIMENTO)),
    rateio: percentual([cena.ref.categorias[0], '100']),
    ...extra,
  });
}

async function pendenteCom(
  tituloId: string,
  executor: Executor,
): Promise<{ readonly id: string; readonly aprovadores: readonly string[] }> {
  const { rows } = await executor.query<{ id: string; aprovadores: string[] }>(
    `select s.id, array(select n #>> '{usuarioIds,0}' from jsonb_array_elements(s.regra_snapshot -> 'niveis')
                          with ordinality as e(n, i) order by e.i) as aprovadores
       from solicitacoes_aprovacao s where s.titulo_id = $1 and s.status = 'pendente'`,
    [tituloId],
  );
  const [pendente] = rows;
  if (pendente === undefined) throw new Error('o título não tem solicitação pendente');
  return pendente;
}

/** O primeiro nomeado de cada um dos `quantos` primeiros níveis aprova, e a solicitação avança. */
export async function aprovarNiveis(tituloId: string, quantos: number, executor: Executor): Promise<void> {
  const { id: solicitacaoId, aprovadores } = await pendenteCom(tituloId, executor);
  const { organizacaoId } = (await ultimaSolicitacao(tituloId, executor)) ?? { organizacaoId: '' };
  for (const [indice, usuarioId] of aprovadores.slice(0, quantos).entries()) {
    const nivel = indice + 1;
    await decidir({ organizacaoId, solicitacaoId, usuarioId, nivel }, executor);
    const mudanca =
      nivel === aprovadores.length ? `status = 'aprovada'` : `nivel_atual = ${String(nivel + 1)}`;
    await mudarSolicitacao(solicitacaoId, mudanca, executor);
  }
}

const relido = async (cena: Cena, t: Titulo): Promise<Titulo> => tituloDe(await ler(cena, t.id));

/** Estado P: em aprovação, com o 1º nível já cumprido por Ana. */
export async function emAprovacao(cena: Cena, t: Titulo): Promise<Titulo> {
  await comoDonoEmTransacao(async (c) => aprovarNiveis(t.id, 1, c));
  return relido(cena, t);
}

/** Aprova todos os níveis e abre o título, no mesmo COMMIT. */
export async function aprovarTudo(id: string, executor: Executor): Promise<void> {
  await aprovarNiveis(id, Number.MAX_SAFE_INTEGER, executor);
  const abrir = `update titulos set status = 'aberto', aprovado_em = $2, versao = versao + 1 where id = $1`;
  await executor.query(abrir, [id, T1]);
}

/** Estado A: aberto, aprovado em T1. */
export async function aprovado(cena: Cena, t: Titulo): Promise<Titulo> {
  await comoDonoEmTransacao(async (c) => aprovarTudo(t.id, c));
  return relido(cena, t);
}

/** Estado R: rejeitado por Ana no 1º nível. */
export async function rejeitado(cena: CenaDaEdicao, t: Titulo): Promise<Titulo> {
  await comoDonoEmTransacao(async (c) => {
    const { id: solicitacaoId } = await pendenteCom(t.id, c);
    const organizacaoId = cena.ref.empresa;
    await decidir({ organizacaoId, solicitacaoId, usuarioId: cena.ana, decisao: 'rejeitar' }, c);
    await mudarSolicitacao(solicitacaoId, `status = 'rejeitada'`, c);
    await c.query(`update titulos set status = 'rejeitado', versao = versao + 1 where id = $1`, [t.id]);
  });
  return relido(cena, t);
}

/** Muda o valor da parcela única (o rateio de 100% acompanha). */
export const comTotal = (t: Titulo, valor: string): object => ({
  parcelamento: manual(parcela(valor, VENCIMENTO, parcelaEm(t, 0).id)),
});

/** Muda só o vencimento da parcela única. */
export const comVencimento = (t: Titulo, vencimento: string): object => ({
  parcelamento: manual(parcela(t.valorTotal, vencimento, parcelaEm(t, 0).id)),
});

export interface SolicitacaoDaFoto {
  readonly numero: number;
  readonly status: string;
  readonly motivo: string;
  readonly nivel: number | null;
  readonly versao: number;
  readonly regra: string | null;
  readonly decisoes: number;
}

export interface Foto {
  readonly status: string;
  readonly aprovadoEm: string | null;
  /** Impedidos de decidir, na ordem em que editaram. */
  readonly editores: readonly string[];
  readonly versao: number;
  readonly solicitacoes: readonly SolicitacaoDaFoto[];
}

/** O que a edição pode fazer com a aprovação do título, como gravado. */
export async function fotografar(id: string): Promise<Foto> {
  const { rows } = await dono.query<Omit<Foto, 'aprovadoEm'> & { readonly aprovadoEm: Date | null }>(
    `select t.status, t.aprovado_em as "aprovadoEm", t.editores_sensiveis as editores, t.versao,
            coalesce((select jsonb_agg(jsonb_build_object(
                'numero', s.numero, 'status', s.status, 'motivo', s.motivo, 'nivel', s.nivel_atual,
                'versao', s.versao, 'regra', s.regra_id,
                'decisoes', (select count(*) from aprovacao_decisoes d where d.solicitacao_id = s.id))
              order by s.numero) from solicitacoes_aprovacao s where s.titulo_id = t.id), '[]') as solicitacoes
       from titulos t where t.id = $1`,
    [id],
  );
  const [linha] = rows;
  if (linha === undefined) throw new Error('título não encontrado');
  return { ...linha, aprovadoEm: linha.aprovadoEm?.toISOString() ?? null };
}

const RetratoDaEdicao = z.looseObject({});

export interface RegistroDaEdicao {
  readonly acao: string;
  readonly usuario_id: string;
  readonly antes: Record<string, unknown> | null;
  readonly depois: Record<string, unknown>;
  readonly transacao: string;
}

/** Auditoria do título, das parcelas e das solicitações dele, na ordem gravada. */
export async function auditoriasCompletas(id: string): Promise<RegistroDaEdicao[]> {
  const { rows } = await dono.query<RegistroDaEdicao>(
    `select a.acao, a.usuario_id, a.antes, a.depois, a.xmin::text as transacao
       from auditoria_logs a
      where a.entidade_id = $1
         or a.entidade_id in (select p.id from parcelas p where p.titulo_id = $1)
         or a.entidade_id in (select s.id from solicitacoes_aprovacao s where s.titulo_id = $1)
      order by a.created_at, a.id`,
    [id],
  );
  return rows;
}

type NomeDoEfeito = 'edita' | 'volta' | 'reinicia' | 'dispensa';

export interface EdicaoEsperada {
  readonly efeito: NomeDoEfeito;
  /** Vazia = edição não sensível. */
  readonly campos: readonly string[];
  /** A regra da solicitação nova (volta e reinicia). */
  readonly regra?: RegraDoCenario;
  /** `null` = regras não consultadas: a auditoria não leva a chave. */
  readonly alcada: 'com_regra' | 'sem_regra' | 'modulo_desligado' | null;
  readonly parcelasCanceladas?: number;
  readonly confirmaDuplicidade?: boolean;
}

export interface EdicaoPedida {
  readonly t: Titulo;
  readonly corpo: object;
  readonly por?: { readonly cena: Cena; readonly usuarioId: string };
}

interface PassosDoEfeito {
  readonly antes: readonly string[];
  readonly depois: readonly string[];
  readonly status: string | null;
  readonly versoes: number;
}

const PASSOS: Readonly<Record<NomeDoEfeito, PassosDoEfeito>> = {
  edita: { antes: [], depois: [], status: null, versoes: 1 },
  volta: {
    antes: [],
    depois: ['aprovacao.abrir', 'titulo.voltar_para_aprovacao'],
    status: 'aguardando_aprovacao',
    versoes: 2,
  },
  reinicia: {
    antes: ['aprovacao.substituir'],
    depois: ['aprovacao.abrir'],
    status: 'aguardando_aprovacao',
    versoes: 1,
  },
  dispensa: {
    antes: ['aprovacao.dispensar'],
    depois: ['titulo.dispensar_aprovacao'],
    status: 'aberto',
    versoes: 2,
  },
};

const ENCERRADA: Readonly<Partial<Record<NomeDoEfeito, string>>> = {
  reinicia: 'substituida',
  dispensa: 'dispensada',
};

/** As de antes, com a pendente encerrada se for o caso, e a nova no nível 1, sem decisões. */
function solicitacoesEsperadas(antes: Foto, e: EdicaoEsperada): SolicitacaoDaFoto[] {
  const fim = ENCERRADA[e.efeito];
  const anteriores = antes.solicitacoes.map((s) =>
    fim !== undefined && s.status === 'pendente' ? { ...s, status: fim, versao: s.versao + 1 } : s,
  );
  if (e.regra === undefined) return anteriores;
  const numero = anteriores.length + 1;
  const nova = { status: 'pendente', motivo: 'alteracao', nivel: 1, versao: 1, decisoes: 0 };
  return [...anteriores, { ...nova, numero, regra: e.regra.id }];
}

function acoesEsperadas(e: EdicaoEsperada): string[] {
  const { antes, depois } = PASSOS[e.efeito];
  const canceladas = Array<string>(e.parcelasCanceladas ?? 0).fill('parcela.cancelar');
  const confirmada = e.confirmaDuplicidade === true ? ['titulo.confirmar_duplicidade'] : [];
  return [...antes, ...canceladas, 'titulo.editar', ...confirmada, ...depois];
}

function conferirAuditoria(registros: readonly RegistroDaEdicao[], e: EdicaoEsperada): void {
  expect(registros.map((r) => r.acao)).toEqual(acoesEsperadas(e));
  expect(new Set(registros.map((r) => r.transacao)).size).toBe(1);
  const editado = RetratoDaEdicao.parse(registros.find((r) => r.acao === 'titulo.editar')?.depois);
  const { camposSensiveis, alcada } = editado;
  expect({ camposSensiveis, alcada }).toEqual({
    camposSensiveis: e.campos.length === 0 ? undefined : e.campos,
    alcada: e.alcada ?? undefined,
  });
}

/** O campo `aprovacao` do DTO conta a mesma história que o banco. */
function conferirDto(t: Titulo, foto: Foto, regra: RegraDoCenario | undefined): void {
  const { status, aprovadoEm, versao } = foto;
  expect(t).toMatchObject({ status, aprovadoEm, versao });
  if (regra === undefined) return;
  expect(t.aprovacao).toMatchObject({
    situacao: 'pendente',
    regra: { id: regra.id, nome: regra.nome },
    nivelAtual: 1,
    quantidadeDeNiveis: regra.niveis.length,
  });
}

/** D64 (n): a primeira edição sensível depois da aprovação recomeça a lista; as outras acrescentam. */
function editoresApos(antes: Foto, editor: string): readonly string[] {
  if (antes.aprovadoEm !== null) return [editor];
  return antes.editores.includes(editor) ? antes.editores : [...antes.editores, editor];
}

/**
 * Edita pela rota (padrão: Bia) e confere tudo o que a edição toca: status, `aprovado_em`, editores,
 * versão, solicitações, auditoria (ações na ordem, num COMMIT só) e DTO igual ao do GET.
 */
export async function editarNaAlcada(
  cena: CenaDaEdicao,
  { t, corpo, por = { cena: cena.bia, usuarioId: cena.biaId } }: EdicaoPedida,
  esperada: EdicaoEsperada,
): Promise<Titulo> {
  const antes = await fotografar(t.id);
  const jaAuditadas = (await auditoriasCompletas(t.id)).length;
  const { app, ref } = por.cena;

  const resposta = await editar(app, ref.sessao, { id: t.id, corpo: { versao: t.versao, ...corpo } });

  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  const sensivel = esperada.campos.length > 0;
  const { status, versoes } = PASSOS[esperada.efeito];
  const foto = await fotografar(t.id);
  expect(foto).toEqual({
    status: status ?? antes.status,
    aprovadoEm: sensivel ? null : antes.aprovadoEm,
    editores: sensivel ? editoresApos(antes, por.usuarioId) : antes.editores,
    versao: antes.versao + versoes,
    solicitacoes: solicitacoesEsperadas(antes, esperada),
  });
  const novas = (await auditoriasCompletas(t.id)).slice(jaAuditadas);
  conferirAuditoria(novas, esperada);
  expect(new Set(novas.map((r) => r.usuario_id))).toEqual(new Set([por.usuarioId]));
  const depois = tituloDe(resposta);
  conferirDto(depois, foto, esperada.regra);
  conferirInvariantes(depois);
  expect(await relido(por.cena, t)).toEqual(depois);
  return depois;
}

/** Edição recusada por Bia: nada do título, das solicitações nem da auditoria muda. */
export async function recusadaNaAlcada(cena: CenaDaEdicao, t: Titulo, corpo: object): Promise<Recusa> {
  const antes = [await gravadoDo(t.id), await fotografar(t.id), await auditoriasCompletas(t.id)];
  const daBia: CenaComTitulo = { ...cena.bia, t };
  const erro = await recusada(daBia, corpo);
  expect([await gravadoDo(t.id), await fotografar(t.id), await auditoriasCompletas(t.id)]).toEqual(antes);
  return erro;
}

/** O `depois` do último `titulo.editar`. */
export async function ultimaEdicao(id: string): Promise<Record<string, unknown>> {
  const editadas = (await auditoriasCompletas(id)).filter((r) => r.acao === 'titulo.editar');
  return editadas.at(-1)?.depois ?? {};
}
