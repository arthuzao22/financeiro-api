import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

export interface MovimentacoesDaEmpresa {
  readonly organizacaoId: string;
  readonly ids: readonly string[];
}

export interface MovimentacaoConciliada {
  readonly movimentacaoId: string;
  readonly contaId: string;
  readonly conciliacaoId: string;
}

const Linhas = z.array(z.object({ movimentacaoId: z.uuid(), contaId: z.uuid(), conciliacaoId: z.uuid() }));

/** Quais movimentações estão numa conciliação ativa (no máximo uma cada). */
export class MovimentacoesConciliadasRepository {
  async entre(tx: Tx, { organizacaoId, ids }: MovimentacoesDaEmpresa): Promise<MovimentacaoConciliada[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT i.movimentacao_id AS "movimentacaoId", i.conta_id AS "contaId",
             i.conciliacao_id AS "conciliacaoId"
        FROM conciliacao_itens i
       WHERE i.organizacao_id = ${organizacaoId}::uuid AND i.movimentacao_id = ANY(${[...ids]}::uuid[])
         AND i.ativo`;
    return Linhas.parse(linhas);
  }
}
