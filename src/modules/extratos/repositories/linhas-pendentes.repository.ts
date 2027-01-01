import { z } from 'zod';
import type { AlvoDaConciliacao } from '../../../domain/conciliacao/alvo-da-conciliacao.js';
import type { LinhaPendente } from '../../../domain/conciliacao/candidata.js';
import type { QuantasNoAlvo } from '../../../domain/conciliacao/contagem-por-alvo.js';
import type { LinhaAConciliar } from '../../../domain/conciliacao/lado-da-conciliacao.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { consultarPorConjunto } from '../../../infra/db/consulta-por-conjunto.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { ContaDoExtratoGravado } from './extrato-linhas.repository.js';

/** A última linha da página anterior. */
export interface PosicaoNoExtrato {
  readonly data: string;
  readonly id: string;
}

export interface PaginaDePendentes {
  readonly apos: PosicaoNoExtrato | null;
  readonly quantos: number;
}

export interface IdDaLinha {
  readonly organizacaoId: string;
  readonly id: string;
}

/** Uma linha, sem a descrição: conta, data e valor não mudam nunca (gatilho `extrato_linhas_proteger`). */
export interface LinhaDoExtrato extends LinhaAConciliar {
  readonly contaId: string;
  readonly data: DataDeNegocio;
}

/** Quem disputa: a descrição não é lida. */
export type LinhaEmDisputa = Omit<LinhaPendente, 'descricao'>;

const NoAlvo = z.object({
  data: z.string().transform((texto) => DataDeNegocio.deTexto(texto)),
  valor: z.string().transform((texto) => Dinheiro.deTextoComSinal(texto)),
});
const Pendentes = z.array(NoAlvo.extend({ id: z.uuid(), descricao: z.string() }));
const EmDisputa = z.array(NoAlvo.extend({ id: z.uuid() }));
const Contadas = z.array(NoAlvo.extend({ quantas: z.number().int() }));
const Escolhidas = z.array(
  NoAlvo.pick({ valor: true }).extend({ id: z.uuid(), anulada: z.boolean(), conciliado: z.boolean() }),
);

const UmaLinha = z.array(
  NoAlvo.extend({ id: z.uuid(), contaId: z.uuid(), anulada: z.boolean(), conciliado: z.boolean() }),
);

const naoAnuladasDa = ({ organizacaoId, contaId }: ContaDoExtratoGravado): Prisma.Sql => Prisma.sql`
  e.organizacao_id = ${organizacaoId}::uuid AND e.conta_id = ${contaId}::uuid AND e.anulada_em IS NULL`;

/** Da conta, não anuladas e sem conciliação ativa. */
const pendentesDa = (conta: ContaDoExtratoGravado): Prisma.Sql => Prisma.sql`
  ${naoAnuladasDa(conta)}
  AND NOT EXISTS (SELECT 1 FROM conciliacao_itens i
                   WHERE i.organizacao_id = e.organizacao_id AND i.extrato_linha_id = e.id AND i.ativo)`;

/**
 * `IS TRUE` impede o banco de trocar a busca em tabela de hash por um JOIN, que com a estatística de antes de
 * a conta encher relê a conta a cada alvo (o mesmo caso de `ExtratoLinhasRepository.gravadasDoArquivo`).
 */
function nosAlvos(alvos: readonly AlvoDaConciliacao[]): Prisma.Sql {
  const datas = alvos.map(({ data }) => data.paraTexto());
  const valores = alvos.map(({ valor }) => valor.paraDecimal());
  return Prisma.sql`
    e.data = ANY(${[...new Set(datas)]}::date[])
    AND ((e.data, e.valor) IN (
      SELECT a.data, a.valor FROM unnest(${datas}::date[], ${valores}::numeric[]) AS a(data, valor))) IS TRUE`;
}

/**
 * O `WITH` de `e`: as pendentes da conta nos alvos. As conciliadas saem numa busca só, pelos ids já lidos: uma a uma,
 * com a estatística de antes de a empresa entrar, o banco relê os itens dela a cada linha.
 */
const comPendentesNosAlvos = (
  conta: ContaDoExtratoGravado,
  alvos: readonly AlvoDaConciliacao[],
): Prisma.Sql => Prisma.sql`
  WITH achadas AS MATERIALIZED (
    SELECT e.id, e.data, e.valor FROM extrato_linhas e WHERE ${naoAnuladasDa(conta)} AND ${nosAlvos(alvos)}),
  e AS MATERIALIZED (
    SELECT * FROM achadas
     WHERE id NOT IN (SELECT i.extrato_linha_id FROM conciliacao_itens i
                       WHERE i.organizacao_id = ${conta.organizacaoId}::uuid
                         AND i.extrato_linha_id = ANY(ARRAY(SELECT id FROM achadas)) AND i.ativo))`;

/** O que vem depois da posição, com `extrato_linhas` apelidada de `e`. */
export function aposA(apos: PosicaoNoExtrato | null): Prisma.Sql {
  if (apos === null) return Prisma.empty;
  return Prisma.sql`AND (e.data, e.id) < (${apos.data}::date, ${apos.id}::uuid)`;
}

/** As linhas do extrato para conciliar. */
export class LinhasPendentesRepository {
  /**
   * Da data mais nova para a mais antiga. Por conjunto: com a estatística de antes de a conta encher, o banco
   * compararia cada linha com todos os itens conciliados da empresa.
   */
  async listar(
    tx: Tx,
    conta: ContaDoExtratoGravado,
    { apos, quantos }: PaginaDePendentes,
  ): Promise<LinhaPendente[]> {
    const linhas = await consultarPorConjunto(
      tx,
      async (por) => por.$queryRaw<unknown[]>`
      SELECT e.id, e.data::text AS data, e.valor::text AS valor, e.descricao FROM extrato_linhas e
       WHERE ${pendentesDa(conta)} ${aposA(apos)}
       ORDER BY e.data DESC, e.id DESC
       LIMIT ${quantos}`,
    );
    return Pendentes.parse(linhas);
  }

  /** Sem ordem. As conciliadas são lidas de uma vez, pelo mesmo motivo de `escolhidas`. */
  async pendentesPorId(
    tx: Tx,
    { organizacaoId, contaId }: ContaDoExtratoGravado,
    ids: readonly string[],
  ): Promise<LinhaPendente[]> {
    const pedidas = Prisma.sql`${[...ids]}::uuid[]`;
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT e.id, e.data::text AS data, e.valor::text AS valor, e.descricao FROM extrato_linhas e
       WHERE e.organizacao_id = ${organizacaoId}::uuid AND e.conta_id = ${contaId}::uuid
         AND e.id = ANY(${pedidas}) AND e.anulada_em IS NULL
         AND e.id NOT IN (SELECT i.extrato_linha_id FROM conciliacao_itens i
                           WHERE i.organizacao_id = ${organizacaoId}::uuid AND i.extrato_linha_id = ANY(${pedidas})
                             AND i.ativo)`;
    return Pendentes.parse(linhas);
  }

  async contar(
    tx: Tx,
    conta: ContaDoExtratoGravado,
    alvos: readonly AlvoDaConciliacao[],
  ): Promise<QuantasNoAlvo[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      ${comPendentesNosAlvos(conta, alvos)}
      SELECT e.data::text AS data, e.valor::text AS valor, count(*)::int AS quantas FROM e
       GROUP BY e.data, e.valor`;
    return Contadas.parse(linhas);
  }

  async dosAlvos(
    tx: Tx,
    conta: ContaDoExtratoGravado,
    alvos: readonly AlvoDaConciliacao[],
  ): Promise<LinhaEmDisputa[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      ${comPendentesNosAlvos(conta, alvos)}
      SELECT e.id, e.data::text AS data, e.valor::text AS valor FROM e`;
    return EmDisputa.parse(linhas);
  }

  /**
   * As que a pessoa escolheu, também anuladas e já conciliadas. A que falta, ou é de outra empresa ou de outra
   * conta, não vem. As conciliadas são lidas de uma vez: item a item, com a estatística de antes de a empresa
   * conciliar muito, o banco relê todos os itens dela a cada um (500 escolhidas: mais de 40 s).
   */
  async escolhidas(
    tx: Tx,
    { organizacaoId, contaId }: ContaDoExtratoGravado,
    ids: readonly string[],
  ): Promise<LinhaAConciliar[]> {
    const pedidas = Prisma.sql`${[...ids]}::uuid[]`;
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT e.id, e.valor::text AS valor, e.anulada_em IS NOT NULL AS anulada,
             e.id IN (SELECT i.extrato_linha_id FROM conciliacao_itens i
                       WHERE i.organizacao_id = ${organizacaoId}::uuid AND i.extrato_linha_id = ANY(${pedidas})
                         AND i.ativo) AS conciliado
        FROM extrato_linhas e
       WHERE e.organizacao_id = ${organizacaoId}::uuid AND e.conta_id = ${contaId}::uuid
         AND e.id = ANY(${pedidas})`;
    return Escolhidas.parse(linhas);
  }

  /**
   * De qualquer conta da empresa, também anulada ou já conciliada. `IS TRUE` tira a empresa do índice e deixa só
   * a chave primária: com a estatística de antes de a empresa encher, o banco percorreria todas as linhas dela.
   */
  async buscar(tx: Tx, { organizacaoId, id }: IdDaLinha): Promise<LinhaDoExtrato | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT e.id, e.conta_id AS "contaId", e.data::text AS data, e.valor::text AS valor,
             e.anulada_em IS NOT NULL AS anulada,
             EXISTS (SELECT 1 FROM conciliacao_itens i
                      WHERE i.organizacao_id = e.organizacao_id AND i.extrato_linha_id = e.id AND i.ativo
                    ) AS conciliado
        FROM extrato_linhas e
       WHERE e.id = ${id}::uuid AND (e.organizacao_id = ${organizacaoId}::uuid) IS TRUE`;
    return UmaLinha.parse(linhas)[0] ?? null;
  }
}
