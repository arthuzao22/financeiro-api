import type { Tx } from '../../../infra/db/banco.js';

/**
 * Porta: quais contas já têm uso (movimentação, mesmo estornada; linha de extrato a partir da S7).
 * Em lote, para a listagem marcar `emUso` sem uma consulta por conta. Roda na transação de quem
 * chama (com a conta travada, no PATCH).
 */
export interface VerificadorDeUsoDaConta {
  contasEmUso(tx: Tx, organizacaoId: string, ids: readonly string[]): Promise<ReadonlySet<string>>;
}
