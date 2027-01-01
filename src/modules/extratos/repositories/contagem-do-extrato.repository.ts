import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

/** Negativa seria item ativo sem linha válida, que o banco recusa: é defeito, não zero. */
const Contagens = z.array(z.object({ contaId: z.uuid(), linhas: z.number().int().nonnegative() }));
export type LinhasPendentesDaConta = z.infer<typeof Contagens>[number];

/** Quantas linhas do extrato esperam conciliação. */
export class ContagemDoExtratoRepository {
  /**
   * As não anuladas menos as que estão numa conciliação ativa, sem cruzar as duas tabelas: não depende da
   * estatística. Exato porque a linha tem no máximo um item ativo e a anulada, nenhum. A conta sem linha não vem.
   */
  async pendentesPorConta(tx: Tx, organizacaoId: string): Promise<LinhasPendentesDaConta[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT t.conta_id AS "contaId", sum(t.n)::int AS linhas
        FROM (SELECT e.conta_id, count(*) AS n FROM extrato_linhas e
               WHERE e.organizacao_id = ${organizacaoId}::uuid AND e.anulada_em IS NULL
               GROUP BY e.conta_id
              UNION ALL
              SELECT i.conta_id, -count(*) FROM conciliacao_itens i
               WHERE i.organizacao_id = ${organizacaoId}::uuid AND i.ativo AND i.extrato_linha_id IS NOT NULL
               GROUP BY i.conta_id) t
       GROUP BY t.conta_id`;
    return Contagens.parse(linhas);
  }
}
