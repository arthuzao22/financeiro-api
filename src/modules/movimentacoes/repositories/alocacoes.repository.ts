import { z } from 'zod';
import type { Alocacao } from '../../../domain/baixas/baixa.js';
import type { BaixaDaParcela } from '../../../domain/baixas/baixa-da-parcela.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';

export interface NovaAlocacao {
  readonly id: string;
  readonly organizacaoId: string;
  readonly movimentacaoId: string;
  readonly parcelaId: string;
  readonly alocacao: Alocacao;
}

export interface ParcelaNoLivro {
  readonly organizacaoId: string;
  readonly parcelaId: string;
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
  async inserir(tx: Tx, nova: NovaAlocacao): Promise<void> {
    const { principal, juros, multa, desconto } = nova.alocacao;
    await tx.$executeRaw`
      INSERT INTO movimentacao_alocacoes (id, organizacao_id, movimentacao_id, parcela_id, principal, juros,
                                          multa, desconto)
      VALUES (${nova.id}::uuid, ${nova.organizacaoId}::uuid, ${nova.movimentacaoId}::uuid,
              ${nova.parcelaId}::uuid, ${principal.paraDecimal()}::numeric, ${juros.paraDecimal()}::numeric,
              ${multa.paraDecimal()}::numeric, ${desconto.paraDecimal()}::numeric)`;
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
