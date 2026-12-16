import { Router } from 'express';
import type { MiddlewaresPlataforma } from '../plataforma/plataforma.routes.js';
import type { PlataformaAuditoriaController } from './controllers/plataforma-auditoria.controller.js';

/**
 * /plataforma/auditoria (S2.9, D42): a cadeia de leitura da plataforma
 * (`autenticar → csrf → exigirAdminPlataforma → exigirSegundoFator`), sem empresa, permissão nem módulo.
 */
export function rotasAuditoriaDaPlataforma(
  c: PlataformaAuditoriaController,
  m: MiddlewaresPlataforma,
): Router {
  return Router().get('/', m.autenticar, m.csrf, m.exigirAdminPlataforma, m.exigirSegundoFator, c.listar);
}
