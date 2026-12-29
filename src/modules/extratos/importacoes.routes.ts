import { type RequestHandler, Router } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresTitulos } from '../titulos/titulos.routes.js';
import type { ImportacoesController } from './controllers/importacoes.controller.js';
import { ConfirmarImportacaoValidator } from './validators/confirmar-importacao.validator.js';
import { CriarImportacaoValidator } from './validators/criar-importacao.validator.js';
import { DescartarImportacaoValidator } from './validators/descartar-importacao.validator.js';
import { DesfazerImportacaoValidator } from './validators/desfazer-importacao.validator.js';

/** `autenticar → csrf → contextoOrg → exigirModulo('bancario') → exigir('extratos.importar')`. */
const cadeia = (m: MiddlewaresTitulos): RequestHandler[] => [
  m.autenticar,
  m.csrf,
  m.contextoOrg,
  m.exigirModulo('bancario'),
  m.exigir('extratos.importar'),
];

/** /importacoes (S7.3b; confirmar, descartar e desfazer, S7.4). Limite de escritas dos títulos, compartilhado. */
export function rotasImportacoes(c: ImportacoesController, m: MiddlewaresTitulos): Router {
  const daEscrita = [...cadeia(m), ...m.limitarEscritaDeTitulos, m.idempotencia];
  return Router()
    .post('/', ...daEscrita, comCorpo(new CriarImportacaoValidator(), c.criar))
    .get('/:id', ...cadeia(m), c.ver)
    .post('/:id/confirmar', ...daEscrita, comCorpo(new ConfirmarImportacaoValidator(), c.confirmar))
    .post('/:id/descartar', ...daEscrita, comCorpo(new DescartarImportacaoValidator(), c.descartar))
    .post('/:id/desfazer', ...daEscrita, comCorpo(new DesfazerImportacaoValidator(), c.desfazer));
}
