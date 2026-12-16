import { Router } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresPlataforma } from '../plataforma/plataforma.routes.js';
import type { ModeloDaPlataformaController } from './controllers/modelo-da-plataforma.controller.js';
import { TrocarModeloValidator } from './validators/trocar-modelo.validator.js';

/**
 * /plataforma/modelo-plano-de-contas (S3.2, D44): a cadeia da plataforma (`autenticar → csrf →
 * exigirAdminPlataforma → exigirSegundoFator → idempotencia (PUT)`), sem empresa, permissão nem módulo.
 */
export function rotasModeloDaPlataforma(c: ModeloDaPlataformaController, m: MiddlewaresPlataforma): Router {
  const acesso = [m.autenticar, m.csrf, m.exigirAdminPlataforma, m.exigirSegundoFator];
  return Router()
    .get('/', ...acesso, c.obter)
    .put('/', ...acesso, m.idempotencia, comCorpo(new TrocarModeloValidator(), c.trocar));
}
