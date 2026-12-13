import type { Options as OpcoesDoLimite } from 'express-rate-limit';
import type { Redis } from 'ioredis';
import { RedisStore, type RedisReply } from 'rate-limit-redis';

type Simples = boolean | number | string;

const ehSimples = (valor: unknown): valor is Simples =>
  typeof valor === 'boolean' || typeof valor === 'number' || typeof valor === 'string';

/** O ioredis devolve `unknown`; nil dentro da lista vira `false`, como o store espera. */
function paraResposta(valor: unknown): RedisReply {
  if (ehSimples(valor)) return valor;
  if (Array.isArray(valor)) return valor.map((item: unknown) => (ehSimples(item) ? item : false));
  throw new Error('resposta inesperada do valkey');
}

/**
 * Contagem do rate limit no Valkey, uma chave por limitador (`zflow:rl:<nome>:`): as instâncias
 * da API somam o mesmo balde (copiado do ZGo). O `init` carrega o script Lua na montagem, antes
 * de conectar; a falha aí é esperada (o store carrega de novo no primeiro uso). Erro de contagem
 * propaga: quem monta o limitador decide (o login responde 503).
 */
export class StoreDeLimiteRedis extends RedisStore {
  constructor(redis: Redis, nome: string) {
    super({
      prefix: `zflow:rl:${nome}:`,
      sendCommand: async (comando: string, ...argumentos: string[]) =>
        paraResposta(await redis.call(comando, ...argumentos)),
    });
  }

  override async init(opcoes: OpcoesDoLimite): Promise<void> {
    await super.init(opcoes).catch(() => undefined);
  }

  /** O desconto ao fim da resposta não tem catch no express-rate-limit: não pode rejeitar. */
  override async decrement(chave: string): Promise<void> {
    await super.decrement(chave).catch(() => undefined);
  }
}
