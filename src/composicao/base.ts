import type { Env } from '../config/env.js';
import { VERSAO_API } from '../config/versao.js';
import { Banco } from '../infra/db/banco.js';
import { criarLogger, type Logger } from '../infra/logger.js';
import { LogRastreador } from '../infra/observabilidade/log-rastreador.js';
import type { RastreadorDeErros } from '../infra/observabilidade/rastreador-de-erros.js';
import { SentryRastreador } from '../infra/observabilidade/sentry-rastreador.js';
import { ConexaoRedis } from '../infra/redis/conexao-redis.js';

/** Peças de infraestrutura que todos os módulos recebem na montagem. Cresce a cada tarefa da S0. */
export interface Base {
  readonly env: Env;
  readonly logger: Logger;
  readonly banco: Banco;
  readonly rastreador: RastreadorDeErros;
}

/** Sentry quando há SENTRY_DSN; sem ele, log com `alerta: true`. */
export function montarRastreador(env: Env, logger: Logger): RastreadorDeErros {
  const log = new LogRastreador(logger);
  const { SENTRY_DSN, NODE_ENV } = env.valores;
  if (SENTRY_DSN === undefined) return log;
  return SentryRastreador.iniciar({ dsn: SENTRY_DSN, ambiente: NODE_ENV, versao: VERSAO_API }, log);
}

/**
 * Valkey da API (rate limit). Fica fora da `Base`: o worker não o monta. O cliente é preguiçoso
 * (`lazyConnect`), mas o primeiro comando conecta; os limitadores mandam `SCRIPT LOAD` já na
 * montagem, então quem monta a API também fecha o cliente (`server.ts`).
 */
export function montarRedis(env: Env, logger: Logger): ConexaoRedis | null {
  const { REDIS_URL } = env.valores;
  return REDIS_URL === undefined ? null : new ConexaoRedis(REDIS_URL, logger);
}

export function montarBase(env: Env): Base {
  const logger = criarLogger(env.valores.LOG_LEVEL);
  return {
    env,
    logger,
    banco: new Banco(env.valores.DATABASE_URL),
    rastreador: montarRastreador(env, logger),
  };
}
