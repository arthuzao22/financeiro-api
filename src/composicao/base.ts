import type { Env } from '../config/env.js';
import { ConexaoPostgres } from '../infra/db/conexao-postgres.js';
import { criarLogger, type Logger } from '../infra/logger.js';

/** Peças de infraestrutura que todos os módulos recebem na montagem. Cresce a cada tarefa da S0. */
export interface Base {
  readonly env: Env;
  readonly logger: Logger;
  /** Provisória até a S0.4, quando a classe `Banco` toma o lugar. */
  readonly banco: ConexaoPostgres;
}

export function montarBase(env: Env): Base {
  return {
    env,
    logger: criarLogger(env.valores.LOG_LEVEL),
    banco: new ConexaoPostgres(env.valores.DATABASE_URL),
  };
}
