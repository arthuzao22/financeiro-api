import { Router, type RequestHandler } from 'express';
import type { MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { TitulosController } from './controllers/titulos.controller.js';
import { CriarTituloValidator } from './validators/criar-titulo.validator.js';

export interface MiddlewaresTitulos extends MiddlewaresDeCadastro {
  /** 30 escritas por minuto por usuário na empresa ativa (depois do `exigir`, antes da idempotência). */
  readonly limitarEscritaDeTitulos: readonly RequestHandler[];
}

/**
 * /titulos (S4.3): sem `exigirModulo` (`contas_a_pagar` e `contas_a_receber` são sempre ativos; o
 * tipo vem no corpo). `autenticar → csrf → contextoOrg → exigir → limite → idempotencia`.
 */
export function rotasTitulos(c: TitulosController, m: MiddlewaresTitulos): Router {
  const base = [m.autenticar, m.csrf, m.contextoOrg];
  return Router().post(
    '/',
    ...base,
    m.exigir('titulos.criar'),
    ...m.limitarEscritaDeTitulos,
    m.idempotencia,
    comCorpo(new CriarTituloValidator(), c.criar),
  );
}
