import { type RequestHandler, Router } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresTitulos } from '../titulos/titulos.routes.js';
import type { BaixasController } from './controllers/baixas.controller.js';
import { BaixaMultiplaValidator } from './validators/baixa-multipla.validator.js';
import { PedirExcessoValidator } from './validators/pedir-excesso.validator.js';
import { RegistrarBaixaValidator } from './validators/registrar-baixa.validator.js';

/** `autenticar → csrf → contextoOrg → exigir('baixas.registrar') → exigir('titulos.ver')`. */
const cadeiaDeLeitura = (m: MiddlewaresTitulos): RequestHandler[] => [
  m.autenticar,
  m.csrf,
  m.contextoOrg,
  m.exigir('baixas.registrar'),
  m.exigir('titulos.ver'),
];

/** A de leitura, o limite de escritas dos títulos (cada pedido conta 1) e a `Idempotency-Key`. */
const cadeiaDeEscrita = (m: MiddlewaresTitulos): RequestHandler[] => [
  ...cadeiaDeLeitura(m),
  ...m.limitarEscritaDeTitulos,
  m.idempotencia,
];

/**
 * /titulos/:id/baixas (S6.4b) e /titulos/:id/baixas/excesso (S6.4e3): `autenticar → csrf → contextoOrg →
 * exigir('baixas.registrar') → exigir('titulos.ver') → limite → idempotencia`. Sem `exigirModulo`, como em
 * /titulos (`contas_a_pagar` é sempre ativo). Exige `titulos.ver` porque a baixa devolve o título completo e
 * o pedido, os valores dele; o limite de escritas é o dos títulos, compartilhado. A prévia (S6.5b) só lê: as
 * mesmas permissões, sem o limite de escritas nem a idempotência.
 */
export function rotasBaixas(c: BaixasController, m: MiddlewaresTitulos): Router {
  const cadeia = cadeiaDeEscrita(m);
  return Router()
    .get('/:id/baixas/previa', ...cadeiaDeLeitura(m), c.previa)
    .post('/:id/baixas', ...cadeia, comCorpo(new RegistrarBaixaValidator(), c.registrar))
    .post('/:id/baixas/excesso', ...cadeia, comCorpo(new PedirExcessoValidator(), c.pedirExcesso));
}

/** /baixas (S6.6c): várias parcelas numa movimentação só, com a cadeia de `POST /titulos/:id/baixas`. */
export function rotasBaixaMultipla(c: BaixasController, m: MiddlewaresTitulos): Router {
  return Router().post(
    '/',
    ...cadeiaDeEscrita(m),
    comCorpo(new BaixaMultiplaValidator(), c.registrarMultipla),
  );
}
