import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

const Linhas = z.array(z.object({ existe: z.boolean() })).length(1);

/**
 * Só se a empresa ainda tem título aguardando aprovação (D64 e); lê direto para não depender de `titulos`.
 * Mesma condição de `TitulosAguardandoRepository` (várias empresas): mudou uma, mude a outra.
 */
export class AprovacoesPendentesRepository {
  async existem(tx: Tx, organizacaoId: string): Promise<boolean> {
    const linhas = Linhas.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT EXISTS (
          SELECT 1 FROM titulos
           WHERE organizacao_id = ${organizacaoId}::uuid
             AND tipo = 'pagar' AND status = 'aguardando_aprovacao'
        ) AS existe`,
    );
    return linhas.some((linha) => linha.existe);
  }
}
