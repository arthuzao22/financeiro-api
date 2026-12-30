import { type RequestHandler, Router } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresTitulos } from '../titulos/titulos.routes.js';
import type { ExtratosController } from './controllers/extratos.controller.js';
import { CriarPelaLinhaValidator } from './validators/criar-pela-linha.validator.js';

/** Lança no livro e concilia: exige as duas permissões. Limite de escritas dos títulos, compartilhado. */
const cadeia = (m: MiddlewaresTitulos): RequestHandler[] => [
  m.autenticar,
  m.csrf,
  m.contextoOrg,
  m.exigirModulo('bancario'),
  m.exigir('conciliacao.operar'),
  m.exigir('bancario.movimentar'),
  ...m.limitarEscritaDeTitulos,
  m.idempotencia,
];

/** /extratos (S7.7b): a linha do extrato já importado. A importação fica em /importacoes. */
export function rotasExtratos(c: ExtratosController, m: MiddlewaresTitulos): Router {
  return Router().post(
    '/:linhaId/criar-movimentacao',
    ...cadeia(m),
    comCorpo(new CriarPelaLinhaValidator(), c.criarMovimentacao),
  );
}
