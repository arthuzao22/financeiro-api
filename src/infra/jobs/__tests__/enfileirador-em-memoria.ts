import type { EnfileiradorDeJobs, PedidoDeJob } from '../tarefa-da-fila.js';

/** Guarda os pedidos de job, sem pg-boss. */
export class EnfileiradorEmMemoria implements EnfileiradorDeJobs {
  readonly pedidos: PedidoDeJob[] = [];

  async enfileirar(pedido: PedidoDeJob): Promise<void> {
    await Promise.resolve();
    this.pedidos.push(pedido);
  }
}
