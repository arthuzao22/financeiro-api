import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';
import type { VerificadorDeUsoDaConta } from '../../contas-financeiras/services/verificador-de-uso-da-conta.js';

const LinhasDaConta = z.array(z.object({ conta_id: z.uuid() }));

/**
 * As contas com movimentação no livro (D48 c, RN-01), pelo índice `movimentacoes_conta_ix`. A estornada
 * também conta: o livro não se apaga. `EXISTS` para na primeira linha de cada conta: não lê o livro inteiro.
 */
export class UsoDasContasRepository implements VerificadorDeUsoDaConta {
  async contasEmUso(tx: Tx, organizacaoId: string, ids: readonly string[]): Promise<ReadonlySet<string>> {
    if (ids.length === 0) return new Set();
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT DISTINCT c.id AS conta_id FROM unnest(${[...ids]}::uuid[]) AS c(id)
       WHERE EXISTS (SELECT 1 FROM movimentacoes m
                      WHERE m.organizacao_id = ${organizacaoId}::uuid AND m.conta_id = c.id)`;
    return new Set(LinhasDaConta.parse(linhas).map((linha) => linha.conta_id));
  }
}
