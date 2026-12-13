import { montarAuth } from './composicao/auth.js';
import { montarBase, montarRedis, type Base } from './composicao/base.js';
import { type MiddlewaresContainer, montarMiddlewares } from './composicao/middlewares.js';
import { montarSaude } from './composicao/saude.js';
import { montarSenha } from './composicao/senha.js';
import type { Env } from './config/env.js';
import type { ConexaoRedis } from './infra/redis/conexao-redis.js';
import type { SenhaController } from './modules/auth/controllers/senha.controller.js';
import type { WebAuthController } from './modules/auth/controllers/web-auth.controller.js';
import type { SaudeController } from './modules/saude/controllers/saude.controller.js';

/** Tudo que a API usa, montado uma única vez. O worker monta só a `Base` (`src/worker.ts`). */
export interface Container extends Base {
  /** Valkey da API (rate limit); null sem `REDIS_URL`. Quem monta o container fecha. */
  readonly redis: ConexaoRedis | null;
  readonly controllers: {
    readonly saude: SaudeController;
    readonly auth: WebAuthController;
    /** Esqueci a senha, redefinir e aceitar convite (S1.4). */
    readonly senha: SenhaController;
  };
  readonly middlewares: MiddlewaresContainer;
}

export function montarContainer(env: Env): Container {
  const base = montarBase(env);
  const redis = montarRedis(env, base.logger);
  const auth = montarAuth(base);
  return {
    ...base,
    redis,
    controllers: {
      saude: montarSaude(base.banco, redis),
      auth: auth.controller,
      senha: montarSenha(base),
    },
    middlewares: montarMiddlewares(base, auth, redis),
  };
}
