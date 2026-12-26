import { z } from 'zod';
import type { Alocacao } from '../../../domain/baixas/baixa.js';
import type { BaixaDaParcela } from '../../../domain/baixas/baixa-da-parcela.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';

/** Quanto de uma movimentação pagou uma parcela. */
export interface AlocacaoNaParcela extends Alocacao {
  readonly parcelaId: string;
}

export interface LoteDeAlocacoes {
  readonly organizacaoId: string;
  readonly movimentacaoId: string;
  /** Uma por parcela: a repetida viola `movimentacao_alocacoes_parcela_uk`. */
  readonly alocacoes: readonly AlocacaoNaParcela[];
}

export interface ParcelasNoLivro {
  readonly organizacaoId: string;
  readonly parcelaIds: readonly string[];
}

/** Id da parcela → as baixas dela. */
export type BaixasPorParcela = ReadonlyMap<string, readonly BaixaDaParcela[]>;

const LinhasDaBaixa = z.array(
  z.object({
    parcela_id: z.uuid(),
    principal: z.string(),
    multa: z.string(),
    juros: z.string(),
    data: z.string(),
  }),
);

const baixaDe = (linha: z.infer<typeof LinhasDaBaixa>[number]): BaixaDaParcela => ({
  principal: Dinheiro.deTexto(linha.principal),
  multa: Dinheiro.deTexto(linha.multa),
  juros: Dinheiro.deTexto(linha.juros),
  data: DataDeNegocio.deTexto(linha.data),
});

/** Quanto de cada movimentação pagou cada parcela (`movimentacao_alocacoes`, RN-13). Só insere e lê. */
export class AlocacoesRepository {
  /** Um INSERT para todas (unnest). */
  async inserirLote(tx: Tx, { organizacaoId, movimentacaoId, alocacoes }: LoteDeAlocacoes): Promise<void> {
    const ids = alocacoes.map(() => novoUuidV7());
    const parcelas = alocacoes.map(({ parcelaId }) => parcelaId);
    const principais = alocacoes.map(({ principal }) => principal.paraDecimal());
    const juros = alocacoes.map((alocacao) => alocacao.juros.paraDecimal());
    const multas = alocacoes.map(({ multa }) => multa.paraDecimal());
    const descontos = alocacoes.map(({ desconto }) => desconto.paraDecimal());
    await tx.$executeRaw`
      INSERT INTO movimentacao_alocacoes (id, organizacao_id, movimentacao_id, parcela_id, principal, juros,
                                          multa, desconto)
      SELECT a.id, ${organizacaoId}::uuid, ${movimentacaoId}::uuid, a.parcela_id, a.principal, a.juros,
             a.multa, a.desconto
        FROM unnest(${ids}::uuid[], ${parcelas}::uuid[], ${principais}::numeric[], ${juros}::numeric[],
                    ${multas}::numeric[], ${descontos}::numeric[])
             AS a(id, parcela_id, principal, juros, multa, desconto)`;
  }

  /**
   * As baixas sem estorno de cada parcela, por data: a base do limite de encargos (D69, D72 i, D75 a). Para
   * gravar, com o título e as parcelas já travados. Toda parcela pedida vem, mesmo sem baixa.
   */
  async naoEstornadasPorParcela(tx: Tx, parcelas: ParcelasNoLivro): Promise<BaixasPorParcela> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT a.parcela_id, a.principal::text AS principal, a.multa::text AS multa, a.juros::text AS juros,
             m.data_efetiva::text AS data
        FROM movimentacao_alocacoes a
        JOIN movimentacoes m ON m.organizacao_id = a.organizacao_id AND m.id = a.movimentacao_id
       WHERE a.organizacao_id = ${parcelas.organizacaoId}::uuid
         AND a.parcela_id = ANY(${[...parcelas.parcelaIds]}::uuid[])
         AND NOT EXISTS (SELECT 1 FROM movimentacoes e
                          WHERE e.organizacao_id = m.organizacao_id AND e.estorno_de_id = m.id)
       ORDER BY m.data_efetiva, m.id`;
    const porParcela = new Map<string, BaixaDaParcela[]>(parcelas.parcelaIds.map((id) => [id, []]));
    for (const linha of LinhasDaBaixa.parse(linhas)) porParcela.get(linha.parcela_id)?.push(baixaDe(linha));
    return porParcela;
  }
}
