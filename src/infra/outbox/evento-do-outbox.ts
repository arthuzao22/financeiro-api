/** Evento lido do outbox pelo worker, já reservado na transação do lote. */
export interface EventoDoOutbox {
  readonly id: bigint;
  readonly organizacaoId: string | null;
  readonly tipo: string;
  readonly agregadoTipo: string;
  readonly agregadoId: string;
  readonly payload: unknown;
}

/**
 * Para onde o worker entrega cada evento (tempo real, notificações, e-mail...). Lançar erro
 * conta uma tentativa; o evento volta no próximo lote até o limite de tentativas. Com
 * `ErroPermanenteDoEvento`, sai da fila na hora. O payload se lê com `lerPayload`.
 */
export interface DestinoDeEventos {
  /**
   * Precisa ser rápido: roda dentro da transação que trava o lote (com timeout). Só enfileira
   * (emite no socket, põe na fila do pg-boss); trabalho lento ou chamada externa vira job.
   */
  entregar(evento: EventoDoOutbox): Promise<void>;
}
