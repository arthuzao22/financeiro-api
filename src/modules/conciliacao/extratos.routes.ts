import { type RequestHandler, Router } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresTitulos } from '../titulos/titulos.routes.js';
import type { ExtratosController } from './controllers/extratos.controller.js';
import { CriarPelaLinhaValidator } from './validators/criar-pela-linha.validator.js';

const cadeia = (m: MiddlewaresTitulos): RequestHandler[] => [
  m.autenticar,
  m.csrf,
  m.contextoOrg,
  m.exigirModulo('bancario'),
  m.exigir('conciliacao.operar'),
];

/** Lança no livro e concilia: exige as duas permissões. Limite de escritas dos títulos, compartilhado. */
const cadeiaDaCriacao = (m: MiddlewaresTitulos): RequestHandler[] => [
  ...cadeia(m),
  m.exigir('bancario.movimentar'),
  ...m.limitarEscritaDeTitulos,
  m.idempotencia,
];

/** /extratos (GET /, S7.9b; POST /:linhaId/criar-movimentacao, S7.7b): as linhas já importadas. A importação fica em /importacoes. */
export function rotasExtratos(c: ExtratosController, m: MiddlewaresTitulos): Router {
  return Router()
    .get('/', ...cadeia(m), c.listar)
    .post(
      '/:linhaId/criar-movimentacao',
      ...cadeiaDaCriacao(m),
      comCorpo(new CriarPelaLinhaValidator(), c.criarMovimentacao),
    );
}
