/** Quantas vezes o pg-boss refaz um job que falhou, e a partir de quanto tempo (com backoff). */
export interface PoliticaDeRetentativa {
  readonly tentativas: number;
  /** Primeiro intervalo; o pg-boss dobra a cada nova falha (`retryBackoff`). */
  readonly intervaloSegundos: number;
}

/**
 * Consumidor de uma fila do pg-boss (job sob demanda, sem agenda): o `AgendadorDeJobs` registra
 * cada um no `worker.ts`. Lançar erro conta uma falha e o pg-boss refaz até o limite: a entrega é
 * **pelo menos uma vez**, então `executar` precisa tolerar repetição.
 */
export interface TarefaDaFila {
  /** Nome da fila, ex.: `auth.enviar-email`. */
  readonly fila: string;
  readonly retentativa: PoliticaDeRetentativa;
  /**
   * Recebe os mesmos `dados` quando as tentativas acabam, inclusive se o worker morreu no meio ou o job passou do
   * tempo. Tem fila e retentativa próprias; registrada junto com esta.
   */
  readonly aoEsgotar?: TarefaDaFila;
  /** `dados` vem do JSON do job: a tarefa valida (Zod) antes de usar. */
  executar(dados: unknown): Promise<void>;
}

export interface PedidoDeJob {
  readonly fila: string;
  readonly dados: Readonly<Record<string, string>>;
  /**
   * Identifica o pedido (ex.: `outbox:<id do evento>`): o mesmo pedido enfileirado duas vezes vira
   * um job só (o id do job deriva desta chave).
   */
  readonly chaveUnica: string;
}

/** Porta de quem enfileira (o destino do outbox); o `AgendadorDeJobs` implementa. */
export interface EnfileiradorDeJobs {
  enfileirar(pedido: PedidoDeJob): Promise<void>;
}
