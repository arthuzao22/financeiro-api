import { Router } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresTitulos } from '../titulos/titulos.routes.js';
import type { BaixasController } from './controllers/baixas.controller.js';
import { PedirExcessoValidator } from './validators/pedir-excesso.validator.js';
import { RegistrarBaixaValidator } from './validators/registrar-baixa.validator.js';

/**
 * /titulos/:id/baixas (S6.4b) e /titulos/:id/baixas/excesso (S6.4e3): `autenticar → csrf → contextoOrg →
 * exigir('baixas.registrar') → exigir('titulos.ver') → limite → idempotencia`. Sem `exigirModulo`, como em
 * /titulos (`contas_a_pagar` é sempre ativo). Exige `titulos.ver` porque a baixa devolve o título completo e
 * o pedido, os valores dele; o limite de escritas é o dos títulos, compartilhado.
 */
export function rotasBaixas(c: BaixasController, m: MiddlewaresTitulos): Router {
  const cadeia = [
    m.autenticar,
    m.csrf,
    m.contextoOrg,
    m.exigir('baixas.registrar'),
    m.exigir('titulos.ver'),
    ...m.limitarEscritaDeTitulos,
    m.idempotencia,
  ];
  return Router()
    .post('/:id/baixas', ...cadeia, comCorpo(new RegistrarBaixaValidator(), c.registrar))
    .post('/:id/baixas/excesso', ...cadeia, comCorpo(new PedirExcessoValidator(), c.pedirExcesso));
}
