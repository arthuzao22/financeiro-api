import type { IncrementResponse, Store } from 'express-rate-limit';

/** Store do rate limit com o Valkey fora: toda contagem falha (como a conexão recusada). */
export class StoreDeLimiteFora implements Store {
  readonly prefix = 'fora:';

  increment(_chave: string): Promise<IncrementResponse> {
    return Promise.reject(new Error('valkey fora do ar (teste)'));
  }

  decrement(_chave: string): void {
    return undefined;
  }

  resetKey(_chave: string): void {
    return undefined;
  }
}
