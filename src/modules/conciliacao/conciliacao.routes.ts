import { type RequestHandler, Router } from 'express';
import type { PermissaoDaEmpresa } from '../../domain/permissoes/catalogo.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresTitulos } from '../titulos/titulos.routes.js';
import type { ConciliacaoController } from './controllers/conciliacao.controller.js';
import { AceitarSugestoesValidator } from './validators/aceitar-sugestoes.validator.js';
import { ConciliarValidator } from './validators/conciliar.validator.js';
import { DesfazerConciliacaoValidator } from './validators/desfazer-conciliacao.validator.js';

/** `autenticar → csrf → contextoOrg → exigirModulo('bancario') → exigir(permissao)`. */
const cadeia = (
  m: MiddlewaresTitulos,
  permissao: PermissaoDaEmpresa = 'conciliacao.operar',
): RequestHandler[] => [m.autenticar, m.csrf, m.contextoOrg, m.exigirModulo('bancario'), m.exigir(permissao)];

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
 * /conciliacao (GET /sugestoes, S7.6; GET /pendentes e /pendentes/livro, S7.9c: só ids de conta, período e
 * quantidades; POST /, S7.7a: só ids e total; POST /sugestoes/aceitar, S7.7c; POST /:id/desfazer, S7.8b, que
 * exige só `conciliacao.desfazer`). Limite de escritas dos títulos, compartilhado.
 */
export function rotasConciliacao(c: ConciliacaoController, m: MiddlewaresTitulos): Router {
  const escrita = [...m.limitarEscritaDeTitulos, m.idempotencia];
  return Router()
    .get('/sugestoes', ...cadeiaDasSugestoes(m), c.sugestoes)
    .get('/pendentes', ...cadeia(m), c.pendentes)
    .get('/pendentes/livro', ...cadeia(m), c.pendentesNoLivro)
    .post('/', ...cadeia(m), ...escrita, comCorpo(new ConciliarValidator(), c.conciliar))
    .post(
      '/sugestoes/aceitar',
      ...cadeiaDasSugestoes(m),
      ...escrita,
      comCorpo(new AceitarSugestoesValidator(), c.aceitarSugestoes),
    )
    .post(
      '/:id/desfazer',
      ...cadeia(m, 'conciliacao.desfazer'),
      ...escrita,
      comCorpo(new DesfazerConciliacaoValidator(), c.desfazer),
    );
}
