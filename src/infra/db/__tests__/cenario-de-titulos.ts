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
  /** Só para aguardando_aprovacao: a regra da solicitação (padrão: uma nova, com outro aprovador). */
  readonly regra?: RegraDoCenario;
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
} as const;

/** Só a linha de titulos: um aguardando_aprovacao assim é recusado no COMMIT (07b). */
export async function inserirSoOTitulo(dados: NovoTitulo, executor: Executor = dono): Promise<string> {
  const id = dados.id ?? randomUUID();
  const t = { ...PADRAO_DO_TITULO, ...dados };
  await executor.query(
    `insert into titulos (id, organizacao_id, tipo, pessoa_id, descricao, documento_numero, linha_digitavel,
                          competencia, valor_total, status, criado_por, aprovado_em, cancelado_motivo, versao)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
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
    ],
  );
  return id;
}

/** Título e a solicitação da criação (nesta ordem: a FK exige o título). */
async function inserirEmAprovacao(dados: NovoTitulo, executor: Executor): Promise<string> {
  const { organizacaoId } = dados;
  const regra = dados.regra ?? (await regraComAprovador(organizacaoId, executor));
  const tituloId = await inserirSoOTitulo(dados, executor);
  await inserirSolicitacao({ organizacaoId, tituloId, regra }, executor);
  return tituloId;
}

/**
 * Título como a criação o grava; aguardando_aprovacao nasce com a solicitação, no mesmo COMMIT
 * (um executor recebido já está dentro de uma transação).
 */
export async function inserirTitulo(dados: NovoTitulo, executor: Executor = dono): Promise<string> {
  if (dados.status !== 'aguardando_aprovacao') return inserirSoOTitulo(dados, executor);
  if (executor !== dono) return inserirEmAprovacao(dados, executor);
  const id = dados.id ?? randomUUID();
  await comoDonoEmTransacao(async (conexao) => {
    await inserirEmAprovacao({ ...dados, id }, conexao);
  });
  return id;
}

/** Título padrão (aberto, R$ 100,00) da empresa do cenário. */
export async function inserirTituloDa(
  empresa: EmpresaDeTitulos,
  dados: Partial<NovoTitulo> = {},
  executor: Executor = dono,
): Promise<string> {
  const base = {
    organizacaoId: empresa.organizacaoId,
    pessoaId: empresa.pessoaId,
    criadoPor: empresa.usuarioId,
  };
  return inserirTitulo({ ...base, ...dados }, executor);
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

/**
 * Baixa (ou estorno) do principal da parcela: valor_baixado e status no mesmo UPDATE, com o status
 * de situacaoApos (RN-13).
 */
export async function baixarParcela(
  id: string,
  valorBaixado: string,
  executor: Executor = dono,
): Promise<void> {
  await executor.query(
    `update parcelas
        set valor_baixado = $2::numeric,
            status = case when $2::numeric = 0 then 'aberta'
                          when $2::numeric < valor then 'parcial'
                          else 'liquidada' end,
            versao = versao + 1, updated_at = now()
      where id = $1`,
    [id, valorBaixado],
  );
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

type Preparo = (ciclo: Ciclo, executor: Executor) => Promise<void>;

/** O que a aprovação grava antes do UPDATE do título; os outros destinos não têm nada a gravar. */
const PREPAROS: Readonly<Record<string, Preparo>> = {
  aguardando_aprovacao: garantirEmAprovacao,
  rejeitado: async (ciclo, executor) => decidirCiclo(ciclo, 'rejeitar', executor),
  aberto: dispensarCiclo,
  aberto_aprovado: async (ciclo, executor) => {
    // Reabrir o que já foi aprovado (ex.: estorno do liquidado) não é outra aprovação.
    if (ciclo.aprovadoEm === null) await decidirCiclo(ciclo, 'aprovar', executor);
  },
};

/**
 * Leva o título ao estado, como dono, pelo ciclo real da aprovação: solicitação → decisão de outra
 * pessoa → título, num COMMIT só. A versão do título sobe 1 por chamada, qualquer que seja o caminho.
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
