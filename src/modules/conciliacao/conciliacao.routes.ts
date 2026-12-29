import { type RequestHandler, Router } from 'express';
import type { MiddlewaresDoLivro } from '../movimentacoes/movimentacoes.routes.js';
import type { ConciliacaoController } from './controllers/conciliacao.controller.js';

/**
 * Além de conciliar, exige ver títulos e cadastros: a resposta traz parcelas e nomes de pessoas. Sem uma das
 * permissões, 403 na rota inteira, como no livro (D85 c).
 */
const cadeiaDasSugestoes = (m: MiddlewaresDoLivro): RequestHandler[] => [
  m.autenticar,
  m.csrf,
  m.contextoOrg,
  m.exigirModulo('bancario'),
  m.exigir('conciliacao.operar'),
  m.exigir('titulos.ver'),
  m.exigir('cadastros.ver'),
];

/** /conciliacao (S7.6: GET /sugestoes). */
export function rotasConciliacao(c: ConciliacaoController, m: MiddlewaresDoLivro): Router {
  return Router().get('/sugestoes', ...cadeiaDasSugestoes(m), c.sugestoes);
}
