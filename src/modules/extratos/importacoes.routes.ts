import { type RequestHandler, Router } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresTitulos } from '../titulos/titulos.routes.js';
import type { ImportacoesController } from './controllers/importacoes.controller.js';
import { CriarImportacaoValidator } from './validators/criar-importacao.validator.js';

/** `autenticar → csrf → contextoOrg → exigirModulo('bancario') → exigir('extratos.importar')`. */
const cadeia = (m: MiddlewaresTitulos): RequestHandler[] => [
  m.autenticar,
  m.csrf,
  m.contextoOrg,
  m.exigirModulo('bancario'),
  m.exigir('extratos.importar'),
];

/** /importacoes (S7.3b). O limite de escritas é o dos títulos, compartilhado. */
export function rotasImportacoes(c: ImportacoesController, m: MiddlewaresTitulos): Router {
  const daEscrita = [...cadeia(m), ...m.limitarEscritaDeTitulos, m.idempotencia];
  return Router()
    .post('/', ...daEscrita, comCorpo(new CriarImportacaoValidator(), c.criar))
    .get('/:id', ...cadeia(m), c.ver);
}
