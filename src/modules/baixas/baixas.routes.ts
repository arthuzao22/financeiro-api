import { Router } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresTitulos } from '../titulos/titulos.routes.js';
import type { BaixasController } from './controllers/baixas.controller.js';
import { RegistrarBaixaValidator } from './validators/registrar-baixa.validator.js';

/**
 * /titulos/:id/baixas (S6.4b): `autenticar → csrf → contextoOrg → exigir('baixas.registrar') →
 * exigir('titulos.ver') → limite → idempotencia`. Sem `exigirModulo`, como em /titulos (`contas_a_pagar` é sempre
 * ativo). Exige `titulos.ver` porque devolve o título completo; o limite de escritas é o dos títulos, compartilhado.
 */
export function rotasBaixas(c: BaixasController, m: MiddlewaresTitulos): Router {
  return Router().post(
    '/:id/baixas',
    m.autenticar,
    m.csrf,
    m.contextoOrg,
    m.exigir('baixas.registrar'),
    m.exigir('titulos.ver'),
    ...m.limitarEscritaDeTitulos,
    m.idempotencia,
    comCorpo(new RegistrarBaixaValidator(), c.registrar),
  );
}
