import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

const Linhas = z.array(z.object({ existe: z.boolean() })).length(1);

/**
 * Só se a empresa ainda tem solicitação pendente, de título ou de excesso de multa e juros (D64 e); lê
 * direto para não depender de `aprovacoes`. Mesma condição de `TitulosAguardandoRepository` (várias
 * empresas): mudou uma, mude a outra.
 */
export class AprovacoesPendentesRepository {
  async existem(tx: Tx, organizacaoId: string): Promise<boolean> {
    const linhas = Linhas.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT EXISTS (
          SELECT 1 FROM solicitacoes_aprovacao
           WHERE organizacao_id = ${organizacaoId}::uuid AND status = 'pendente'
        ) AS existe`,
    );
    return linhas.some((linha) => linha.existe);
  }
}
