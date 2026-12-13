import type { RequestHandler } from 'express';
import { IdempotenciaRepository } from '../infra/idempotencia/idempotencia.repository.js';
import type { ConexaoRedis } from '../infra/redis/conexao-redis.js';
import { StoreDeLimiteRedis } from '../infra/redis/store-de-limite-redis.js';
import { autenticar } from '../middlewares/autenticar.js';
import { permitirSoOPainel } from '../middlewares/cors.js';
import { exigirCsrf } from '../middlewares/csrf.js';
import { idempotencia } from '../middlewares/idempotencia.js';
import {
  type ArmazemDeLimites,
  limitarEsqueciSenha,
  limitarGeral,
  limitarLinkDeSenha,
  limitarLogin,
} from '../middlewares/rate-limit.js';
import type { PecasAuth } from './auth.js';
import type { Base } from './base.js';

/**
 * Middlewares da API que dependem de services e da infraestrutura. Só o container da API os
 * monta (o worker não): os limitadores com Valkey abrem o socket já na montagem. Cresce na S1.5
 * (`contextoOrg`, `exigir`).
 */
export interface MiddlewaresContainer {
  readonly cors: RequestHandler;
  readonly limitarGeral: RequestHandler;
  readonly autenticar: RequestHandler;
  readonly csrf: RequestHandler;
  /** Rotas de identidade (sem empresa ativa): a chave vale para o usuário. */
  readonly idempotenciaDeIdentidade: RequestHandler;
  readonly limitarLogin: readonly RequestHandler[];
  readonly limitarEsqueciSenha: readonly RequestHandler[];
  /** Redefinir senha e aceitar convite (token do link). */
  readonly limitarLinkDeSenha: readonly RequestHandler[];
}

/** Com Valkey, a contagem é compartilhada entre as instâncias; sem ele, fica na memória. */
function montarArmazem(redis: ConexaoRedis | null, base: Pick<Base, 'logger'>): ArmazemDeLimites | null {
  if (redis === null) return null;
  return { criar: (nome) => new StoreDeLimiteRedis(redis.comandos, nome), logger: base.logger };
}

export function montarMiddlewares(
  base: Base,
  auth: PecasAuth,
  redis: ConexaoRedis | null,
): MiddlewaresContainer {
  const { env, banco } = base;
  const armazem = montarArmazem(redis, base);
  const geral = { porMinuto: env.valores.LIMITE_REQUISICOES_POR_MINUTO, cookieDeSessao: auth.cookies.sessao };
  return {
    cors: permitirSoOPainel(env.valores.WEB_ORIGEM),
    limitarGeral: limitarGeral(geral, armazem),
    autenticar: autenticar(auth.sessoes, auth.cookies.sessao),
    csrf: exigirCsrf(auth.csrf),
    idempotenciaDeIdentidade: idempotencia(new IdempotenciaRepository(banco), { exigeEmpresa: false }),
    limitarLogin: limitarLogin(armazem),
    limitarEsqueciSenha: limitarEsqueciSenha(armazem),
    limitarLinkDeSenha: limitarLinkDeSenha(armazem),
  };
}
