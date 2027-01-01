import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type {
  PeriodoDoExtrato,
  PeriodosDoExtrato,
} from '../../movimentacoes/services/periodos-do-extrato.js';

const Periodos = z.array(z.object({ contaId: z.uuid(), inicio: z.iso.date(), fim: z.iso.date() }));

const linhasDaConta = (organizacaoId: string): Prisma.Sql => Prisma.sql`
  SELECT e.data FROM extrato_linhas e
   WHERE e.organizacao_id = ${organizacaoId}::uuid AND e.conta_id = c.id AND e.anulada_em IS NULL`;

/**
 * O período importado de cada conta: a primeira e a última linha pelo `extrato_linhas_conta_ix`, sem ler as do
 * meio. A conta sem linha não vem.
 */
export class PeriodosDoExtratoRepository implements PeriodosDoExtrato {
  async porConta(tx: Tx, organizacaoId: string): Promise<PeriodoDoExtrato[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT c.id AS "contaId", a.data::text AS inicio, z.data::text AS fim
        FROM contas_financeiras c
       CROSS JOIN LATERAL (${linhasDaConta(organizacaoId)} ORDER BY e.data, e.id LIMIT 1) a
       CROSS JOIN LATERAL (${linhasDaConta(organizacaoId)} ORDER BY e.data DESC, e.id DESC LIMIT 1) z
       WHERE c.organizacao_id = ${organizacaoId}::uuid`;
    return Periodos.parse(linhas);
  }
}
