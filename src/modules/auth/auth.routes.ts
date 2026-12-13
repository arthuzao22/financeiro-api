import { Router, type RequestHandler } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { SenhaController } from './controllers/senha.controller.js';
import type { WebAuthController } from './controllers/web-auth.controller.js';
import { AceitarConviteLogadoValidator } from './validators/aceitar-convite-logado.validator.js';
import { AceitarConviteValidator } from './validators/aceitar-convite.validator.js';
import { EsqueciSenhaValidator } from './validators/esqueci-senha.validator.js';
import { LoginValidator } from './validators/login.validator.js';
import { RedefinirSenhaValidator } from './validators/redefinir-senha.validator.js';
import { TrocarOrganizacaoValidator } from './validators/trocar-organizacao.validator.js';

export interface MiddlewaresAuth {
  readonly autenticar: RequestHandler;
  readonly csrf: RequestHandler;
  /** Idempotência sem empresa ativa (`exigeEmpresa: false`): a chave vale para o usuário. */
  readonly idempotenciaDeIdentidade: RequestHandler;
  readonly limitarLogin: readonly RequestHandler[];
  readonly limitarEsqueciSenha: readonly RequestHandler[];
  readonly limitarLinkDeSenha: readonly RequestHandler[];
}

export interface ControllersAuth {
  readonly web: WebAuthController;
  readonly senha: SenhaController;
}

/**
 * /auth do painel. O login é público (rate limit por IP e e-mail, sem CSRF nem idempotência: não
 * há sessão e a resposta leva o token CSRF). Logout: sessão + CSRF + idempotência. Troca de
 * organização: sessão + CSRF, sem idempotência (naturalmente idempotente; a troca muda a empresa
 * que compõe a chave). `contextoOrg`, `exigirModulo` e `exigir` não se aplicam: são rotas da sessão.
 */
export function rotasAuth(c: ControllersAuth, m: MiddlewaresAuth): Router {
  const trocar = comCorpo(new TrocarOrganizacaoValidator(), c.web.trocarOrganizacao);
  return Router()
    .post('/login', ...m.limitarLogin, comCorpo(new LoginValidator(), c.web.login))
    .get('/me', m.autenticar, c.web.me)
    .post('/logout', m.autenticar, m.csrf, m.idempotenciaDeIdentidade, c.web.logout)
    .post('/trocar-organizacao', m.autenticar, m.csrf, trocar)
    .use(rotasDeSenha(c.senha, m));
}

/**
 * Senha e convite (S1.4). Públicas, com rate limit e sem idempotência (sem sessão para compor a
 * chave; o token do link é de uso único). O aceite de quem já tem senha exige sessão + CSRF +
 * idempotência.
 */
function rotasDeSenha(c: SenhaController, m: MiddlewaresAuth): Router {
  const logado = comCorpo(new AceitarConviteLogadoValidator(), c.aceitarConviteLogado);
  return Router()
    .post('/esqueci-senha', ...m.limitarEsqueciSenha, comCorpo(new EsqueciSenhaValidator(), c.esqueci))
    .post('/redefinir-senha', ...m.limitarLinkDeSenha, comCorpo(new RedefinirSenhaValidator(), c.redefinir))
    .post(
      '/aceitar-convite',
      ...m.limitarLinkDeSenha,
      comCorpo(new AceitarConviteValidator(), c.aceitarConvite),
    )
    .post('/aceitar-convite-logado', m.autenticar, m.csrf, m.idempotenciaDeIdentidade, logado);
}
