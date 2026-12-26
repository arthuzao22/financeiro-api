import { z } from 'zod';
import {
  TIPOS_DE_CONTA_FINANCEIRA,
  type TipoDeContaFinanceira,
} from '../../../domain/contas-financeiras/tipo-de-conta-financeira.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';

export interface SaldoDaConta {
  readonly id: string;
  readonly nome: string;
  readonly tipo: TipoDeContaFinanceira;
  readonly ativo: boolean;
  readonly saldoAtual: Dinheiro;
}

const LinhaDoSaldo = z.object({
  id: z.uuid(),
  nome: z.string(),
  tipo: z.enum(TIPOS_DE_CONTA_FINANCEIRA),
  ativo: z.boolean(),
  saldo_atual: z.string(),
});

/**
 * Os saldos materializados, sempre em `comTenant` e pela empresa no `WHERE`. Uma consulta só, um retrato
 * só.
 */
export class SaldosRepository {
  /** Ativas e inativas (D85 j), por nome e id. */
  async listar(tx: Tx, organizacaoId: string): Promise<SaldoDaConta[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT c.id, c.nome::text AS nome, c.tipo, c.ativo, c.saldo_atual::text AS saldo_atual
        FROM contas_financeiras c
       WHERE c.organizacao_id = ${organizacaoId}::uuid
       ORDER BY c.nome, c.id`;
    return z
      .array(LinhaDoSaldo)
      .parse(linhas)
      .map(({ saldo_atual: saldo, ...conta }) => ({ ...conta, saldoAtual: Dinheiro.deTextoComSinal(saldo) }));
  }
}
