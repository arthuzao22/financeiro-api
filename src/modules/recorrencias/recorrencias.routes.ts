import { type RequestHandler, Router } from 'express';
import type { MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { RecorrenciasController } from './controllers/recorrencias.controller.js';
import { CriarRecorrenciaValidator } from './validators/criar-recorrencia.validator.js';

export interface MiddlewaresDasRecorrencias extends MiddlewaresDeCadastro {
  readonly limitarEscritaDeTitulos: readonly RequestHandler[];
}

/**
 * /recorrencias (S8.3, D117 a): leitura com `titulos.ver`, escrita com `recorrencias.gerenciar`. Sem
 * `exigirModulo` (contas a pagar e a receber são sempre ativos); o limite de escritas é o dos títulos,
 * compartilhado.
 */
export function rotasRecorrencias(c: RecorrenciasController, m: MiddlewaresDasRecorrencias): Router {
  const base = [m.autenticar, m.csrf, m.contextoOrg];
  const leitura = [...base, m.exigir('titulos.ver')];
  const escrita = [...base, m.exigir('recorrencias.gerenciar'), ...m.limitarEscritaDeTitulos, m.idempotencia];
  return Router()
    .get('/', ...leitura, c.listar)
    .get('/:id', ...leitura, c.obter)
    .post('/', ...escrita, comCorpo(new CriarRecorrenciaValidator(), c.criar));
}
