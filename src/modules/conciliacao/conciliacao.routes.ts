import { type RequestHandler, Router } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresTitulos } from '../titulos/titulos.routes.js';
import type { ConciliacaoController } from './controllers/conciliacao.controller.js';
import { AceitarSugestoesValidator } from './validators/aceitar-sugestoes.validator.js';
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
 * permissões, 403 na rota inteira, como no livro (D85 c). Quem aceita as sugestões tem de poder vê-las.
 */
const cadeiaDasSugestoes = (m: MiddlewaresTitulos): RequestHandler[] => [
  ...cadeia(m),
  m.exigir('titulos.ver'),
  m.exigir('cadastros.ver'),
];

/**
 * /conciliacao (GET /sugestoes, S7.6; POST /, S7.7a: a resposta só traz ids e total, então basta
 * `conciliacao.operar`; POST /sugestoes/aceitar, S7.7c). Limite de escritas dos títulos, compartilhado.
 */
export function rotasConciliacao(c: ConciliacaoController, m: MiddlewaresTitulos): Router {
  const escrita = [...m.limitarEscritaDeTitulos, m.idempotencia];
  return Router()
    .get('/sugestoes', ...cadeiaDasSugestoes(m), c.sugestoes)
    .post('/', ...cadeia(m), ...escrita, comCorpo(new ConciliarValidator(), c.conciliar))
    .post(
      '/sugestoes/aceitar',
      ...cadeiaDasSugestoes(m),
      ...escrita,
      comCorpo(new AceitarSugestoesValidator(), c.aceitarSugestoes),
    );
}
