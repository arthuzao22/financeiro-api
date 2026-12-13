import { setTimeout as esperar } from 'node:timers/promises';
import { Redis, type RedisOptions } from 'ioredis';
import type { Logger } from '../logger.js';

const TEMPO_DE_COMANDO_MS = 500;
const TEMPO_DE_CONEXAO_MS = 2000;
/** No encerramento, o QUIT espera a resposta; com o Valkey fora, não esperamos mais que isso. */
const TEMPO_DE_SAIDA_MS = 1000;

/**
 * Com o Valkey fora, o comando falha na hora em vez de enfileirar, e quem chama decide (o rate
 * limit do login responde 503). `protocol: 2` como no ZGo (o adapter do Socket.IO, que vem depois,
 * espera RESP2).
 */
const OPCOES_DE_COMANDO = {
  lazyConnect: true,
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  commandTimeout: TEMPO_DE_COMANDO_MS,
  connectTimeout: TEMPO_DE_CONEXAO_MS,
  protocol: 2,
} as const satisfies RedisOptions;

/**
 * Conexão com o Valkey (estado efêmero: rate limit; depois, tempo real). Copiada do ZGo, sem o
 * pub/sub (entra com o tempo real). O cliente é preguiçoso, mas qualquer comando conecta: os
 * limitadores mandam `SCRIPT LOAD` já na montagem. Por isso só o container da API o cria (o
 * worker não), e quem monta o container fecha (`fechar()` no encerramento do `server.ts`; nos
 * testes, sem `REDIS_URL`, nem existe). O log sai só quando o estado muda.
 */
export class ConexaoRedis {
  readonly comandos: Redis;

  constructor(
    url: string,
    private readonly logger: Logger,
  ) {
    this.comandos = new Redis(url, OPCOES_DE_COMANDO);
    this.observar();
  }

  /** Não espera: a API sobe com o Valkey fora, e o ioredis tenta de novo sozinho. */
  conectar(): void {
    this.comandos.connect().catch(() => undefined);
  }

  pronto(): boolean {
    return this.comandos.status === 'ready';
  }

  /** Nunca trava o encerramento: QUIT com prazo se estiver pronto; depois, desconecta. */
  async fechar(): Promise<void> {
    if (this.comandos.status === 'ready') {
      const saida = this.comandos.quit().catch(() => undefined);
      await Promise.race([saida, esperar(TEMPO_DE_SAIDA_MS, undefined, { ref: false })]);
    }
    this.comandos.disconnect();
  }

  private observar(): void {
    let falhando = false;
    this.comandos.on('error', (erro: unknown) => {
      if (falhando) return;
      falhando = true;
      this.logger.warn({ err: erro }, 'valkey indisponível');
    });
    this.comandos.on('ready', () => {
      if (falhando) this.logger.info('valkey de volta');
      falhando = false;
    });
  }
}
