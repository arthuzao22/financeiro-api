import { Prisma } from '../../../infra/db/generated/client.js';
import type { PeriodoDoExtrato } from '../services/periodos-do-extrato.js';
import type { MovimentacaoNaLista } from './listagem-de-movimentacoes.repository.js';

/** De onde a situação lê: do banco (`daEmpresa`) ou do que já foi lido (`daPagina`). */
export interface FontesDaSituacao {
  /** `(id)`: as movimentações numa conciliação ativa, no máximo uma vez cada. */
  readonly ocupadas: Prisma.Sql;
  /** `(id, estorno_de_id)`: os estornos, no máximo um por original. */
  readonly estornos: Prisma.Sql;
  /** As movimentações, com as colunas da tabela que o critério usa. */
  readonly livro: Prisma.Sql;
}

export interface LivroDaEmpresa {
  readonly organizacaoId: string;
  readonly contaId?: string | undefined;
}

export interface LinhasJaLidas {
  readonly organizacaoId: string;
  readonly linhas: readonly MovimentacaoNaLista[];
  /** Das linhas e do estorno ou da original de cada uma, as que estão numa conciliação ativa. */
  readonly conciliadas: readonly string[];
}

/**
 * Com a conta, só o que é dela: o item e o estorno são sempre da conta da movimentação, porque a FK e o gatilho
 * `movimentacoes_lancar` recusam outra.
 */
export function daEmpresa({ organizacaoId, contaId }: LivroDaEmpresa): FontesDaSituacao {
  const naConta = contaId === undefined ? Prisma.empty : Prisma.sql`AND conta_id = ${contaId}::uuid`;
  return {
    ocupadas: Prisma.sql`
      SELECT movimentacao_id AS id FROM conciliacao_itens
       WHERE organizacao_id = ${organizacaoId}::uuid AND ativo AND movimentacao_id IS NOT NULL ${naConta}`,
    estornos: Prisma.sql`
      SELECT id, estorno_de_id FROM movimentacoes
       WHERE organizacao_id = ${organizacaoId}::uuid AND estorno_de_id IS NOT NULL ${naConta}`,
    livro: Prisma.sql`movimentacoes`,
  };
}

/** Sem reler as tabelas: com a estatística velha, procurar pelos ids percorre o livro da empresa. */
export function daPagina({ organizacaoId, linhas, conciliadas }: LinhasJaLidas): FontesDaSituacao {
  const estornadas = linhas.flatMap(({ id, estornoId }) => (estornoId === null ? [] : [{ id, estornoId }]));
  return {
    ocupadas: Prisma.sql`SELECT id FROM unnest(${[...conciliadas]}::uuid[]) AS x(id)`,
    estornos: Prisma.sql`
      SELECT id, estorno_de_id
        FROM unnest(${estornadas.map(({ estornoId }) => estornoId)}::uuid[],
                    ${estornadas.map(({ id }) => id)}::uuid[]) AS x(id, estorno_de_id)`,
    livro: Prisma.sql`
      (SELECT ${organizacaoId}::uuid AS organizacao_id, x.*
         FROM unnest(${linhas.map(({ id }) => id)}::uuid[],
                     ${linhas.map(({ conta }) => conta.id)}::uuid[],
                     ${linhas.map(({ tipo }) => tipo)}::text[],
                     ${linhas.map(({ origem }) => origem)}::text[],
                     ${linhas.map(({ dataEfetiva }) => dataEfetiva.paraTexto())}::date[],
                     ${linhas.map(({ estornoDeId }) => estornoDeId)}::uuid[])
              AS x(id, conta_id, tipo, origem, data_efetiva, estorno_de_id))`,
  };
}

/** O `WITH` de `comSituacao`. */
export const conjuntosDaSituacao = (
  { ocupadas, estornos }: FontesDaSituacao,
  periodos: readonly PeriodoDoExtrato[],
): Prisma.Sql => Prisma.sql`
  WITH ocupadas AS MATERIALIZED (${ocupadas}), estornos AS MATERIALIZED (${estornos}),
  periodos AS (
    SELECT * FROM unnest(${periodos.map(({ contaId }) => contaId)}::uuid[],
                         ${periodos.map(({ inicio }) => inicio)}::date[],
                         ${periodos.map(({ fim }) => fim)}::date[]) AS x(conta_id, inicio, fim))`;

/** O livro como `m`, com o que `SITUACAO` consulta. `ot`: a outra do par original e estorno, se conciliada. */
export const comSituacao = ({ livro }: FontesDaSituacao): Prisma.Sql => Prisma.sql`
  FROM ${livro} m
  JOIN contas_financeiras c ON c.organizacao_id = m.organizacao_id AND c.id = m.conta_id
  LEFT JOIN ocupadas o ON o.id = m.id
  LEFT JOIN estornos s ON s.estorno_de_id = m.id
  LEFT JOIN ocupadas ot ON ot.id = COALESCE(m.estorno_de_id, s.id)
  LEFT JOIN periodos p ON p.conta_id = m.conta_id`;

/**
 * O critério único da situação (D112), do contador, do filtro e do campo: vale a primeira que servir. A nascida do
 * extrato é pendente em qualquer data (P-78); o ajuste de saldo não tem linha no banco (D91). Com um lado só do par
 * conciliado, o outro segue o período, mesmo sendo ajuste.
 */
export const SITUACAO = Prisma.sql`
  CASE
    WHEN o.id IS NOT NULL THEN 'conciliada'
    WHEN c.tipo = 'caixa' THEN 'nao_precisa'
    WHEN COALESCE(m.estorno_de_id, s.id) IS NOT NULL AND ot.id IS NULL THEN 'nao_precisa'
    WHEN m.origem = 'conciliacao' AND s.id IS NULL THEN 'pendente'
    WHEN m.tipo = 'ajuste_saldo' AND s.id IS NULL THEN 'nao_precisa'
    WHEN m.data_efetiva BETWEEN p.inicio AND p.fim THEN 'pendente'
    ELSE 'sem_extrato'
  END`;
