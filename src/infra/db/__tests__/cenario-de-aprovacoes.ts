// Peças da aprovação para os testes de banco das migrations 07 aprovacoes e 07b
// aprovacoes_protecoes (S5.2, docs/04 P12; D60, D61): aprovador com vínculo ativo, regra com os
// níveis, solicitação com o retrato igual à regra viva, decisão e mudança da solicitação. Cada
// função é um comando: quem precisa de várias no mesmo COMMIT passa a conexão da transação.
import { randomUUID } from 'node:crypto';
import { comoApp, criarUsuario, dono, type Executor } from './cenario-de-cadastros.js';

/** Vínculo da pessoa com a empresa (só o sistema convida sem passar pela equipe). */
export async function vincular(
  organizacaoId: string,
  usuarioId: string,
  vinculo: { readonly papel?: string; readonly status?: string } = {},
): Promise<void> {
  await comoApp({ sistema: true }, async (c) =>
    c.query(
      `insert into organizacao_usuarios (id, organizacao_id, usuario_id, papel, status)
       values ($1, $2, $3, $4, $5)`,
      [randomUUID(), organizacaoId, usuarioId, vinculo.papel ?? 'operador', vinculo.status ?? 'ativo'],
    ),
  );
}

/** Pessoa nova com vínculo ativo na empresa. */
export async function criarMembro(organizacaoId: string, papel = 'operador'): Promise<string> {
  const id = await criarUsuario();
  await vincular(organizacaoId, id, { papel });
  return id;
}

/** Um nível como o retrato o guarda (exatamente estas 4 chaves). */
export interface NivelDoRetrato {
  readonly ordem: number;
  readonly aprovacoesMinimas: number;
  readonly usuarioIds: readonly string[];
  readonly papel: string | null;
}

export const porPessoas = (ordem: number, minimo: number, usuarioIds: readonly string[]): NivelDoRetrato => ({
  ordem,
  aprovacoesMinimas: minimo,
  usuarioIds,
  papel: null,
});

export const porPapel = (ordem: number, minimo: number, papel: string): NivelDoRetrato => ({
  ordem,
  aprovacoesMinimas: minimo,
  usuarioIds: [],
  papel,
});

/** A regra gravada e o retrato que uma solicitação dela leva. */
export interface RegraDoCenario {
  readonly id: string;
  /** O retrato leva o nome, que o detalhe do título mostra (S5.4); sem ele, o do cenário. */
  readonly nome?: string;
  readonly niveis: readonly NivelDoRetrato[];
}

export interface NovaRegra {
  readonly organizacaoId: string;
  readonly niveis: readonly NivelDoRetrato[];
  readonly nome?: string;
  readonly prioridade?: number;
  readonly ativo?: boolean;
  readonly tipoTitulo?: string;
  readonly valorMinimo?: string | null;
  readonly valorMaximo?: string | null;
  readonly categoriaIds?: readonly string[];
  readonly centroCustoIds?: readonly string[];
}

/** Faixa no teto da coluna: a regra do cenário não alcança os títulos que a API cria nos testes. */
const PADRAO_DA_REGRA = {
  nome: 'Regra do cenário',
  prioridade: 0,
  ativo: true,
  tipoTitulo: 'pagar',
  valorMinimo: '9999999999999.99',
  valorMaximo: null,
  categoriaIds: [],
  centroCustoIds: [],
} as const;

/** Regra e níveis num comando só: a conferência dos níveis 1..n é no COMMIT. */
export async function inserirRegra(dados: NovaRegra, executor: Executor = dono): Promise<RegraDoCenario> {
  const id = randomUUID();
  const r = { ...PADRAO_DA_REGRA, ...dados };
  await executor.query(
    `with regra as (
       insert into regras_aprovacao (id, organizacao_id, nome, ativo, tipo_titulo, valor_minimo,
                                     valor_maximo, categoria_ids, centro_custo_ids, prioridade)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $11))
     insert into regra_niveis (id, organizacao_id, regra_id, ordem, aprovacoes_minimas,
                               aprovadores_usuario_ids, aprovadores_papel)
     select gen_random_uuid(), $2, $1, (n ->> 'ordem')::int, (n ->> 'aprovacoesMinimas')::int,
            array(select e.u::uuid from jsonb_array_elements_text(n -> 'usuarioIds')
                    with ordinality as e(u, i) order by e.i),
            n ->> 'papel'
       from jsonb_array_elements($10::jsonb) as n`,
    [
      id,
      r.organizacaoId,
      r.nome,
      r.ativo,
      r.tipoTitulo,
      r.valorMinimo,
      r.valorMaximo,
      r.categoriaIds,
      r.centroCustoIds,
      JSON.stringify(r.niveis),
      r.prioridade,
    ],
  );
  return { id, nome: r.nome, niveis: r.niveis };
}

/** Regra de um nível com um aprovador novo (nunca o criador do título). */
export async function regraComAprovador(
  organizacaoId: string,
  executor: Executor = dono,
): Promise<RegraDoCenario> {
  const aprovador = await criarMembro(organizacaoId);
  return inserirRegra({ organizacaoId, niveis: [porPessoas(1, 1, [aprovador])] }, executor);
}

export interface NovaSolicitacao {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly regra: RegraDoCenario;
  readonly numero?: number;
  readonly motivo?: string;
  readonly nivelAtual?: number;
  readonly status?: string;
}

/** Solicitação com regra: padrão, a primeira do título (criacao), pendente no nível 1. */
export async function inserirSolicitacao(dados: NovaSolicitacao, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  const s = { numero: 1, motivo: 'criacao', nivelAtual: 1, status: 'pendente', ...dados };
  const { id: regraId, nome = PADRAO_DA_REGRA.nome, niveis } = s.regra;
  await executor.query(
    `insert into solicitacoes_aprovacao (id, organizacao_id, titulo_id, numero, regra_id, regra_snapshot,
                                         motivo, nivel_atual, status)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      s.organizacaoId,
      s.tituloId,
      s.numero,
      regraId,
      JSON.stringify({ id: regraId, nome, niveis }),
      s.motivo,
      s.nivelAtual,
      s.status,
    ],
  );
  return id;
}

export interface NovoExcesso {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly parcelaId: string;
  readonly regra: RegraDoCenario;
  /** Quem pediu desde a última decisão da parcela; o último é o usuário da sessão (D74 d). Texto = literal do array. */
  readonly solicitantes: readonly string[] | string;
  readonly numero?: number;
  readonly teto?: string;
  readonly limite?: string;
  readonly previsto?: string;
}

/** Pedido de excesso de multa e juros da parcela (08d): padrão, teto de R$ 60,00 sobre limite de R$ 43,33. */
export async function inserirExcesso(dados: NovoExcesso, executor: Executor): Promise<string> {
  const id = randomUUID();
  const { id: regraId, nome = PADRAO_DA_REGRA.nome, niveis } = dados.regra;
  await executor.query(
    `insert into solicitacoes_aprovacao (id, organizacao_id, titulo_id, numero, regra_id, regra_snapshot,
                                         motivo, nivel_atual, status, parcela_id, teto_encargos,
                                         limite_encargos, previsto_encargos, solicitantes)
     values ($1, $2, $3, $4, $5, $6, 'excesso_na_baixa', 1, 'pendente', $7, $8, $9, $10, $11)`,
    [
      id,
      dados.organizacaoId,
      dados.tituloId,
      dados.numero ?? 1,
      regraId,
      JSON.stringify({ id: regraId, nome, niveis }),
      dados.parcelaId,
      dados.teto ?? '60.00',
      dados.limite ?? '43.33',
      dados.previsto ?? '23.33',
      dados.solicitantes,
    ],
  );
  return id;
}

/** D61 f: a dispensa registrada no reenvio do rejeitado (sem regra, retrato nem nível). */
export async function inserirDispensa(
  dados: { readonly organizacaoId: string; readonly tituloId: string; readonly numero: number },
  executor: Executor = dono,
): Promise<string> {
  const id = randomUUID();
  await executor.query(
    `insert into solicitacoes_aprovacao (id, organizacao_id, titulo_id, numero, motivo, status)
     values ($1, $2, $3, $4, 'reenvio', 'dispensada')`,
    [id, dados.organizacaoId, dados.tituloId, dados.numero],
  );
  return id;
}

export interface NovaDecisao {
  readonly organizacaoId: string;
  readonly solicitacaoId: string;
  readonly usuarioId: string;
  readonly nivel?: number;
  readonly decisao?: string;
  readonly justificativa?: string | null;
}

/** Decisão no nível 1; rejeitar leva a justificativa que a RN-12 exige. */
export async function decidir(dados: NovaDecisao, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  const decisao = dados.decisao ?? 'aprovar';
  const padrao = decisao === 'rejeitar' ? 'Valor acima do contrato' : null;
  const justificativa = dados.justificativa === undefined ? padrao : dados.justificativa;
  await executor.query(
    `insert into aprovacao_decisoes (id, organizacao_id, solicitacao_id, nivel, usuario_id, decisao, justificativa)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [id, dados.organizacaoId, dados.solicitacaoId, dados.nivel ?? 1, dados.usuarioId, decisao, justificativa],
  );
  return id;
}

/** UPDATE da solicitação; `mudanca` é a lista de colunas do SET, constante do teste. */
export async function mudarSolicitacao(
  id: string,
  mudanca: string,
  executor: Executor = dono,
): Promise<void> {
  await executor.query(
    `update solicitacoes_aprovacao set ${mudanca}, versao = versao + 1, updated_at = now() where id = $1`,
    [id],
  );
}

/** A última solicitação do título (maior numero), com o primeiro nomeado do nível 1. */
export interface UltimaSolicitacao {
  readonly id: string;
  readonly organizacaoId: string;
  readonly numero: number;
  readonly status: string;
  readonly nivelAtual: number | null;
  readonly aprovadorId: string | null;
}

export async function ultimaSolicitacao(
  tituloId: string,
  executor: Executor = dono,
): Promise<UltimaSolicitacao | null> {
  const { rows } = await executor.query<UltimaSolicitacao>(
    `select id, organizacao_id as "organizacaoId", numero, status, nivel_atual as "nivelAtual",
            regra_snapshot #>> '{niveis,0,usuarioIds,0}' as "aprovadorId"
       from solicitacoes_aprovacao where titulo_id = $1 order by numero desc limit 1`,
    [tituloId],
  );
  return rows[0] ?? null;
}

/** A pendente do título, com quem pode decidir por ela. */
export async function pendenteDe(
  tituloId: string,
  executor: Executor = dono,
): Promise<UltimaSolicitacao & { readonly aprovadorId: string }> {
  const ultima = await ultimaSolicitacao(tituloId, executor);
  if (ultima?.status !== 'pendente') throw new Error('o título não tem solicitação pendente');
  const { aprovadorId } = ultima;
  if (aprovadorId === null) throw new Error('o nível 1 da solicitação não nomeia ninguém');
  return { ...ultima, aprovadorId };
}

/** O nomeado decide e a solicitação (de um nível) encerra; falta o título, no mesmo COMMIT. */
export async function decidirPendente(
  tituloId: string,
  decisao: 'aprovar' | 'rejeitar',
  executor: Executor,
): Promise<void> {
  const { id, organizacaoId, aprovadorId } = await pendenteDe(tituloId, executor);
  await decidir({ organizacaoId, solicitacaoId: id, usuarioId: aprovadorId, decisao }, executor);
  await mudarSolicitacao(
    id,
    decisao === 'aprovar' ? `status = 'aprovada'` : `status = 'rejeitada'`,
    executor,
  );
}
