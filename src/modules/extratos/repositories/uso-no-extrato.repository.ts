import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';
import type { VerificadorDeUsoDaConta } from '../../contas-financeiras/services/verificador-de-uso-da-conta.js';

const LinhasDaConta = z.array(z.object({ conta_id: z.uuid() }));

/**
 * As contas com linha de extrato (D48 c), pelo índice `extrato_linhas_conta_ix`. A anulada não conta: senão,
 * importar na conta errada a travaria para sempre (D97).
 */
export class UsoNoExtratoRepository implements VerificadorDeUsoDaConta {
  async contasEmUso(tx: Tx, organizacaoId: string, ids: readonly string[]): Promise<ReadonlySet<string>> {
    if (ids.length === 0) return new Set();
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT DISTINCT c.id AS conta_id FROM unnest(${[...ids]}::uuid[]) AS c(id)
       WHERE EXISTS (SELECT 1 FROM extrato_linhas e
                      WHERE e.organizacao_id = ${organizacaoId}::uuid AND e.conta_id = c.id
                        AND e.anulada_em IS NULL)`;
    return new Set(LinhasDaConta.parse(linhas).map((linha) => linha.conta_id));
  }
}
