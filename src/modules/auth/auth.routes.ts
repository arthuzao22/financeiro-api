import { Router, type RequestHandler } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { WebAuthController } from './controllers/web-auth.controller.js';
import { LoginValidator } from './validators/login.validator.js';
import { TrocarOrganizacaoValidator } from './validators/trocar-organizacao.validator.js';

export interface MiddlewaresAuth {
  readonly autenticar: RequestHandler;
  readonly csrf: RequestHandler;
  /** Idempotência sem empresa ativa (`exigeEmpresa: false`): a chave vale para o usuário. */
  readonly idempotenciaDeIdentidade: RequestHandler;
  readonly limitarLogin: readonly RequestHandler[];
}

/**
 * /auth do painel. O login é público (rate limit por IP e e-mail, sem CSRF nem idempotência: não
 * há sessão e a resposta leva o token CSRF). Logout: sessão + CSRF + idempotência. Troca de
 * organização: sessão + CSRF, sem idempotência (naturalmente idempotente; a troca muda a empresa
 * que compõe a chave). `contextoOrg`, `exigirModulo` e `exigir` não se aplicam: são rotas da sessão.
 */
export function rotasAuth(c: WebAuthController, m: MiddlewaresAuth): Router {
  const trocar = comCorpo(new TrocarOrganizacaoValidator(), c.trocarOrganizacao);
  return Router()
    .post('/login', ...m.limitarLogin, comCorpo(new LoginValidator(), c.login))
    .get('/me', m.autenticar, c.me)
    .post('/logout', m.autenticar, m.csrf, m.idempotenciaDeIdentidade, c.logout)
    .post('/trocar-organizacao', m.autenticar, m.csrf, trocar);
}
