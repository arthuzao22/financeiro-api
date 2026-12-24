// Cena dos testes de banco da aprovação (S5.2, docs/04 P12): um título a pagar de R$ 100,00 em
// aprovação, com a regra de 2 níveis e gente para cada papel da segregação (RN-08). As mensagens são
// as dos gatilhos da 07b aprovacoes_protecoes, conferidas por igualdade.
import {
  criarMembro,
  decidir,
  inserirRegra,
  mudarSolicitacao,
  type NivelDoRetrato,
  porPapel,
  porPessoas,
  type RegraDoCenario,
  ultimaSolicitacao,
  vincular,
} from './cenario-de-aprovacoes.js';
import { comoApp, type ContextoApp, dono, type Executor } from './cenario-de-cadastros.js';
import { criarEmpresaDeTitulos, type EmpresaDeTitulos, inserirTituloDa } from './cenario-de-titulos.js';

/** Quem é quem na empresa. O criador do título é `usuarioId`. */
interface Gente extends EmpresaDeTitulos {
  /** Nomeadas no nível 1. */
  readonly ana: string;
  readonly bia: string;
  /** Papel aprovador: decide o nível 2. */
  readonly carla: string;
  /** Operador fora de todos os níveis. */
  readonly davi: string;
}

export interface Pessoas extends Gente {
  /** Nível 1: 2 de Ana, Bia e o criador (nomeado para provar que a RN-08 o barra); nível 2: 1 aprovador. */
  readonly regra: RegraDoCenario;
}

export interface Cena extends Pessoas {
  readonly tituloId: string;
  readonly solicitacaoId: string;
}

type Niveis = (gente: Gente) => NivelDoRetrato[];

const doisNiveis: Niveis = (g) => [
  porPessoas(1, 2, [g.ana, g.bia, g.usuarioId]),
  porPapel(2, 1, 'aprovador'),
];

export async function pessoasDaAprovacao(niveis: Niveis = doisNiveis): Promise<Pessoas> {
  const empresa = await criarEmpresaDeTitulos();
  const { organizacaoId } = empresa;
  await vincular(organizacaoId, empresa.usuarioId);
  const gente = {
    ...empresa,
    ana: await criarMembro(organizacaoId),
    bia: await criarMembro(organizacaoId),
    carla: await criarMembro(organizacaoId, 'aprovador'),
    davi: await criarMembro(organizacaoId),
  };
  return { ...gente, regra: await inserirRegra({ organizacaoId, niveis: niveis(gente) }) };
}

/** Título em aprovação (solicitação 1, criacao, pendente no nível 1). */
export async function cenaDeAprovacao(niveis?: Niveis): Promise<Cena> {
  const pessoas = await pessoasDaAprovacao(niveis);
  const tituloId = await inserirTituloDa(pessoas, { status: 'aguardando_aprovacao', regra: pessoas.regra });
  return { ...pessoas, tituloId, solicitacaoId: (await ultimaSolicitacao(tituloId))?.id ?? '' };
}

/** A sessão de uma pessoa da empresa. */
export const sessaoDe = (
  empresa: { readonly organizacaoId: string },
  usuarioId: string,
  extra: ContextoApp = {},
): ContextoApp => ({ organizacaoId: empresa.organizacaoId, usuarioId, ...extra });

/** Uma transação como zflow_app, na sessão da pessoa. */
export async function na(
  empresa: { readonly organizacaoId: string },
  usuarioId: string,
  operacao: (conexao: Executor) => Promise<unknown>,
): Promise<void> {
  await comoApp(sessaoDe(empresa, usuarioId), operacao);
}

/** UPDATE do título; `mudanca` é a lista de colunas do SET, constante do teste. */
export async function mudarTitulo(id: string, mudanca: string, executor: Executor): Promise<void> {
  await executor.query(`update titulos set ${mudanca}, versao = versao + 1 where id = $1`, [id]);
}

/** Cancela o título e as parcelas dele, nessa ordem; `extra` são outras colunas do SET. */
export async function cancelarNa(tituloId: string, executor: Executor, extra = ''): Promise<void> {
  await mudarTitulo(tituloId, `${CANCELADO}${extra}`, executor);
  await executor.query(`update parcelas set status = 'cancelada' where titulo_id = $1`, [tituloId]);
}

/** Muda o total de um título de uma parcela e uma linha de rateio; `extra` são outras colunas do SET. */
export async function mudarTotal(
  tituloId: string,
  novo: { readonly valor: string; readonly extra: string },
  executor: Executor,
): Promise<void> {
  await mudarTitulo(tituloId, `valor_total = ${novo.valor}, ${novo.extra}`, executor);
  await executor.query(`update parcelas set valor = $2 where titulo_id = $1`, [tituloId, novo.valor]);
  await executor.query(`update titulo_rateios set valor = $2 where titulo_id = $1`, [tituloId, novo.valor]);
}

export const APROVADO = `status = 'aberto', aprovado_em = now()`;
export const ABERTO = `status = 'aberto'`;
export const LIQUIDADO = `status = 'liquidado'`;
export const EM_APROVACAO = `status = 'aguardando_aprovacao', aprovado_em = null`;
export const CANCELADO = `status = 'cancelado', cancelado_motivo = 'Lançado em duplicidade'`;
/**
 * D64 n: o SET que põe quem fez a edição sensível entre os editores, como o repository grava: recomeça na
 * primeira depois da aprovação, senão acumula sem repetir (o id é do cenário).
 */
export const editadoPor = (usuarioId: string): string =>
  `editores_sensiveis = case when aprovado_em is not null then array['${usuarioId}']::uuid[]
                             when '${usuarioId}' = any(editores_sensiveis) then editores_sensiveis
                             else array_append(editores_sensiveis, '${usuarioId}') end`;

/** Nível 1 cumprido por Ana e Bia; solicitação no nível 2. */
export async function irAoNivelDois(c: Cena): Promise<void> {
  await na(c, c.ana, async (x) => decidir({ ...c, usuarioId: c.ana }, x));
  await na(c, c.bia, async (x) => {
    await decidir({ ...c, usuarioId: c.bia }, x);
    await mudarSolicitacao(c.solicitacaoId, 'nivel_atual = 2', x);
  });
}

/** Carla decide o último nível e a solicitação fica `aprovada`; falta o título. */
export async function carlaAprova(c: Cena, executor: Executor): Promise<void> {
  await decidir({ ...c, usuarioId: c.carla, nivel: 2 }, executor);
  await mudarSolicitacao(c.solicitacaoId, `status = 'aprovada'`, executor);
}

/** Título aberto pela aprovação dos dois níveis. */
export async function cenaAprovada(): Promise<Cena> {
  const c = await cenaDeAprovacao();
  await irAoNivelDois(c);
  await na(c, c.carla, async (x) => {
    await carlaAprova(c, x);
    await mudarTitulo(c.tituloId, APROVADO, x);
  });
  return c;
}

/** Título rejeitado por Ana (RN-12: uma rejeição encerra). */
export async function cenaRejeitada(): Promise<Cena> {
  const c = await cenaDeAprovacao();
  await na(c, c.ana, async (x) => {
    await decidir({ ...c, usuarioId: c.ana, decisao: 'rejeitar' }, x);
    await mudarSolicitacao(c.solicitacaoId, `status = 'rejeitada'`, x);
    await mudarTitulo(c.tituloId, `status = 'rejeitado'`, x);
  });
  return c;
}

export interface Situacao {
  readonly titulo: string;
  readonly aprovado: boolean;
  readonly numero: number | null;
  readonly solicitacao: string | null;
  readonly nivel: number | null;
}

/** Como ficaram, depois do COMMIT, o título e a última solicitação dele. */
export async function situacaoDe(tituloId: string): Promise<Situacao> {
  const { rows } = await dono.query<Situacao>(
    `select t.status as titulo, t.aprovado_em is not null as aprovado, s.numero,
            s.status as solicitacao, s.nivel_atual as nivel
       from titulos t
       left join lateral (select * from solicitacoes_aprovacao x where x.titulo_id = t.id
                           order by x.numero desc limit 1) s on true
      where t.id = $1`,
    [tituloId],
  );
  const [linha] = rows;
  if (linha === undefined) throw new Error('título não gravado');
  return linha;
}

export const NO_NIVEL_1: Situacao = {
  titulo: 'aguardando_aprovacao',
  aprovado: false,
  numero: 1,
  solicitacao: 'pendente',
  nivel: 1,
};

const recusado = (message: string): object => ({ code: '42501', message });
const invalido = (message: string): object => ({ code: '23514', message });
const deFora = (message: string): object => ({ code: '23503', message });

/** 07c (S5.4b, RN-10): título aprovado ou com solicitação pendente não muda sem reiniciar a aprovação. */
export const semReiniciar = (tabela: 'titulos' | 'parcelas' | 'titulo_rateios'): object =>
  recusado(`${tabela}: edição sensível exige reiniciar a aprovação`);

export const RECUSA = {
  naoPendente: recusado('aprovacao_decisoes: a solicitação não está pendente'),
  criador: recusado('aprovacao_decisoes: quem criou o título não decide'),
  editor: recusado('aprovacao_decisoes: quem fez edição sensível não decide'),
  outroNivel: recusado('aprovacao_decisoes: só se decide o nível atual'),
  foraDoNivel: recusado('aprovacao_decisoes: a pessoa não é aprovadora do nível'),
  nascePendente: recusado('solicitacoes_aprovacao: solicitação nasce pendente, no nível 1'),
  encerrada: recusado('solicitacoes_aprovacao: solicitação encerrada não muda'),
  colunaFixa: recusado('solicitacoes_aprovacao: só o nível e o status mudam'),
  nivel: recusado('solicitacoes_aprovacao: o nível só avança de 1 em 1, com o anterior cumprido'),
  semMinimo: recusado('solicitacoes_aprovacao: aprovada só com o mínimo de aprovações em todos os níveis'),
  semRejeicao: recusado('solicitacoes_aprovacao: rejeitada só com uma decisão de rejeição'),
  soRejeitada: recusado('solicitacoes_aprovacao: solicitação com rejeição só pode ser rejeitada'),
  soPagar: recusado('solicitacoes_aprovacao: só título a pagar passa por aprovação'),
  numero: recusado('solicitacoes_aprovacao: o número segue o da última solicitação do título'),
  motivo: recusado('solicitacoes_aprovacao: o motivo não combina com o histórico do título'),
  outroRetrato: recusado('solicitacoes_aprovacao: o retrato não é o da regra ativa'),
  retratoInvalido: invalido('solicitacoes_aprovacao: retrato da regra inválido'),
  nasceComEditor: recusado('titulos: título nasce sem edição sensível'),
  editorDaSessao: recusado('titulos: a edição sensível é do usuário da sessão'),
  tiraSemEditor: recusado('titulos: tirar a aprovação exige registrar o editor'),
  voltaSemPendente: recusado('titulos: título só volta à aprovação com uma solicitação pendente'),
  abreSemAprovacao: recusado('titulos: título só abre com a última solicitação aprovada ou dispensada'),
  impedido: recusado('titulos: quem criou ou fez edição sensível está entre os aprovadores'),
  aprovadoEm: recusado('titulos: aprovado_em só muda na aprovação'),
  incoerente: recusado('titulos: o status do título não combina com a última solicitação de aprovação'),
  quemPediu: recusado('aprovacao_decisoes: quem pediu o excesso não decide'),
  parcelaComExcesso: recusado('parcelas: parcela liquidada ou cancelada com pedido de excesso pendente'),
  tituloComExcesso: recusado('titulos: só título aberto tem pedido de excesso pendente'),
  foraDoAberto: recusado('solicitacoes_aprovacao: o excesso é de uma parcela em aberto, de título aberto'),
  solicitantes: recusado(
    'solicitacoes_aprovacao: solicitantes são os da parcela desde a última decisão e o da sessão',
  ),
  semNiveis: invalido('regras_aprovacao: a regra precisa de níveis numerados de 1 em diante, sem buraco'),
  pessoaRepetida: invalido('regra_niveis: pessoa repetida no nível'),
  categoria: deFora('regras_aprovacao: categoria não existe na empresa'),
  centro: deFora('regras_aprovacao: centro de custo não existe na empresa'),
  semVinculo: deFora('regra_niveis: aprovador sem vínculo com a empresa'),
} as const;

/** Recusa da própria RLS (a linha não chega aos gatilhos AFTER) e do GRANT. */
export const RLS = /row-level security/;
export const SEM_GRANT = /permission denied/;
