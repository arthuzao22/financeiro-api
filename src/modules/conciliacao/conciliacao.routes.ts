import { type RequestHandler, Router } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresTitulos } from '../titulos/titulos.routes.js';
import type { ConciliacaoController } from './controllers/conciliacao.controller.js';
import { ConciliarValidator } from './validators/conciliar.validator.js';

/** `autenticar → csrf → contextoOrg → exigirModulo('bancario') → exigir('conciliacao.operar')`. */
const cadeia = (m: MiddlewaresTitulos): RequestHandler[] => [
  m.autenticar,
  m.csrf,
  m.contextoOrg,
  m.exigirModulo('bancario'),
  m.exigir('conciliacao.operar'),
];

/**
 * Além de conciliar, exige ver títulos e cadastros: a resposta traz parcelas e nomes de pessoas. Sem uma das
 * permissões, 403 na rota inteira, como no livro (D85 c).
 */
const cadeiaDasSugestoes = (m: MiddlewaresTitulos): RequestHandler[] => [
  ...cadeia(m),
  m.exigir('titulos.ver'),
  m.exigir('cadastros.ver'),
];

/**
 * /conciliacao (GET /sugestoes, S7.6; POST /, S7.7a: a resposta só traz ids e total, então basta
 * `conciliacao.operar`). Limite de escritas dos títulos, compartilhado.
 */
export function rotasConciliacao(c: ConciliacaoController, m: MiddlewaresTitulos): Router {
  const daEscrita = [...cadeia(m), ...m.limitarEscritaDeTitulos, m.idempotencia];
  return Router()
    .get('/sugestoes', ...cadeiaDasSugestoes(m), c.sugestoes)
    .post('/', ...daEscrita, comCorpo(new ConciliarValidator(), c.conciliar));
}
