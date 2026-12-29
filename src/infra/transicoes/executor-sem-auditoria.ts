import type { Tx } from '../db/banco.js';
import type { ExecutorDeTransicao } from './executor-de-transicao.js';
import type { PedidoTransicao, ResultadoTransicao } from './pedido-transicao.js';

/**
 * O executor das ações do sistema que não se auditam. É outro tipo, e não um `ExecutorDeTransicao` montado
 * diferente, para o compilador recusar um no lugar do outro.
 */
export class ExecutorSemAuditoria {
  /** `executor`: montado com `SemAuditoria`, só em `montarExecutorSemAuditoria`. */
  constructor(private readonly executor: ExecutorDeTransicao) {}

  async executar<E extends string, A extends string, C>(
    tx: Tx,
    pedido: PedidoTransicao<E, A, C>,
  ): Promise<ResultadoTransicao<E>> {
    return this.executor.executar(tx, pedido);
  }
}
