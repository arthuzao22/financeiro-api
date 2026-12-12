import type { Env } from '../config/env.js';
import { Banco } from '../infra/db/banco.js';
import { criarLogger, type Logger } from '../infra/logger.js';

/** Peças de infraestrutura que todos os módulos recebem na montagem. Cresce a cada tarefa da S0. */
export interface Base {
  readonly env: Env;
  readonly logger: Logger;
  readonly banco: Banco;
}

export function montarBase(env: Env): Base {
  return {
    env,
    logger: criarLogger(env.valores.LOG_LEVEL),
    banco: new Banco(env.valores.DATABASE_URL),
  };
}
