import type { RequestHandler } from 'express';
import type { AssinadorCsrf } from '../infra/seguranca/assinador-csrf.js';
import { ErroPermissao } from '../shared/errors/index.js';
import { HEADER_CSRF } from '../shared/http/cookies.js';
import { sessaoDa } from './autenticar.js';

const METODOS_SEGUROS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Toda mutação com sessão exige o header `X-CSRF-Token` igual ao HMAC do id da sessão; sem ele
 * ou diferente, 403 `csrf_invalido`. Vem depois de `autenticar`.
 */
export function exigirCsrf(assinador: AssinadorCsrf): RequestHandler {
  return (req, _res, next) => {
    const sessao = sessaoDa(req);
    const seguro = METODOS_SEGUROS.has(req.method);
    if (!seguro && !assinador.confere(sessao.id, req.header(HEADER_CSRF) ?? '')) {
      throw new ErroPermissao('csrf_invalido');
    }
    next();
  };
}
