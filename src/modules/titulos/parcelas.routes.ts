import { Router } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { ParcelasController } from './controllers/parcelas.controller.js';
import type { MiddlewaresTitulos } from './titulos.routes.js';
import { AgendarParcelaValidator } from './validators/agendar-parcela.validator.js';

/**
 * /parcelas: leitura `autenticar → csrf → contextoOrg → exigir('titulos.ver')` (S4.4); agendamento
 * `... → exigir('titulos.editar') → exigir('titulos.ver') → limite → idempotencia` (S4.6, D55 m; o
 * limite de escritas é o mesmo dos títulos, compartilhado).
 */
export function rotasParcelas(c: ParcelasController, m: MiddlewaresTitulos): Router {
  const base = [m.autenticar, m.csrf, m.contextoOrg];
  return Router()
    .get('/', ...base, m.exigir('titulos.ver'), c.listar)
    .patch(
      '/:id/agendamento',
      ...base,
      m.exigir('titulos.editar'),
      m.exigir('titulos.ver'),
      ...m.limitarEscritaDeTitulos,
      m.idempotencia,
      comCorpo(new AgendarParcelaValidator(), c.agendar),
    );
}
