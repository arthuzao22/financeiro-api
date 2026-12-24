import { z } from 'zod';
import type { Alocacao } from '../../../domain/baixas/baixa.js';
import type { BaixaDaParcela } from '../../../domain/baixas/tolerancia-de-baixa.js';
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

const LinhasDaBaixa = z.array(
  z.object({ principal: z.string(), multa: z.string(), juros: z.string(), data: z.string() }),
);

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
   * As baixas da parcela sem estorno, por data: a base da tolerância (D69, D72 i). Leia com o título e a
   * parcela já travados.
   */
  async naoEstornadasDaParcela(tx: Tx, parcela: ParcelaNoLivro): Promise<BaixaDaParcela[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT a.principal::text AS principal, a.multa::text AS multa, a.juros::text AS juros,
             m.data_efetiva::text AS data
        FROM movimentacao_alocacoes a
        JOIN movimentacoes m ON m.organizacao_id = a.organizacao_id AND m.id = a.movimentacao_id
       WHERE a.organizacao_id = ${parcela.organizacaoId}::uuid AND a.parcela_id = ${parcela.parcelaId}::uuid
         AND NOT EXISTS (SELECT 1 FROM movimentacoes e
                          WHERE e.organizacao_id = m.organizacao_id AND e.estorno_de_id = m.id)
       ORDER BY m.data_efetiva, m.id`;
    return LinhasDaBaixa.parse(linhas).map((linha) => ({
      principal: Dinheiro.deTexto(linha.principal),
      multa: Dinheiro.deTexto(linha.multa),
      juros: Dinheiro.deTexto(linha.juros),
      data: DataDeNegocio.deTexto(linha.data),
    }));
  }
}
