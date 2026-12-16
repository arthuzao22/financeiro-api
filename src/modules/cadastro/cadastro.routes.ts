import { Router, type RequestHandler } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { CadastroController } from './controllers/cadastro.controller.js';
import { ConfirmarCadastroValidator } from './validators/confirmar-cadastro.validator.js';
import { CriarCadastroValidator } from './validators/criar-cadastro.validator.js';

export interface MiddlewaresCadastro {
  /** 5 por IP e 3 por e-mail do admin a cada hora; Valkey fora: 503 (fechado). */
  readonly limitarCadastro: readonly RequestHandler[];
  /** O mesmo balde por IP das rotas com o token do link (redefinir senha, aceitar convite). */
  readonly limitarLinkDeSenha: readonly RequestHandler[];
}

/**
 * /cadastro (S2.5, D38). Públicas, como o login e o "esqueci a senha": sem sessão, sem CSRF (não
 * há cookie a proteger) e sem idempotência (sem sessão para compor a chave; o pedido responde
 * sempre igual e o token do link é de uso único). O rate limit vem antes da validação do corpo.
 */
export function rotasCadastro(c: CadastroController, m: MiddlewaresCadastro): Router {
  return Router()
    .post('/', ...m.limitarCadastro, comCorpo(new CriarCadastroValidator(), c.criar))
    .post('/confirmar', ...m.limitarLinkDeSenha, comCorpo(new ConfirmarCadastroValidator(), c.confirmar));
}
