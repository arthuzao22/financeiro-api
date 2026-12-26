import { type RequestHandler, Router } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresTitulos } from '../titulos/titulos.routes.js';
import type { AvulsasController } from './controllers/avulsas.controller.js';
import { LancarAvulsaValidator } from './validators/lancar-avulsa.validator.js';
import { TransferirValidator } from './validators/transferir.validator.js';

/**
 * `autenticar → csrf → contextoOrg → exigirModulo('bancario') → exigir('bancario.movimentar') → limite →
 * idempotencia` (D84 a). O limite de escritas é o dos títulos, compartilhado.
 */
const cadeia = (m: MiddlewaresTitulos): RequestHandler[] => [
  m.autenticar,
  m.csrf,
  m.contextoOrg,
  m.exigirModulo('bancario'),
  m.exigir('bancario.movimentar'),
  ...m.limitarEscritaDeTitulos,
  m.idempotencia,
];

/** /transferencias (S6.8c): dinheiro entre duas contas da empresa. */
export function rotasTransferencias(c: AvulsasController, m: MiddlewaresTitulos): Router {
  return Router().post('/', ...cadeia(m), comCorpo(new TransferirValidator(), c.transferir));
}

/**
 * /movimentacoes (S6.8d): tarifa, rendimento e ajuste de saldo. Convive no prefixo com `rotasEstornos`
 * (`/:id/estornar`, em `baixas`) e com `rotasMovimentacoes` (`GET /`): os caminhos não se cruzam.
 */
export function rotasAvulsas(c: AvulsasController, m: MiddlewaresTitulos): Router {
  return Router().post('/', ...cadeia(m), comCorpo(new LancarAvulsaValidator(), c.lancar));
}
