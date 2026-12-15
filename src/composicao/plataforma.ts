import { Auditor } from '../infra/auditoria/auditor.js';
import { UsuariosRepository } from '../modules/auth/repositories/usuarios.repository.js';
import { AdminDaPlataformaService } from '../modules/auth/services/admin-da-plataforma.service.js';
import { PlataformaPlanosController } from '../modules/plataforma/controllers/plataforma-planos.controller.js';
import { PlanoMapper } from '../modules/plataforma/mappers/plano.mapper.js';
import { PlanosRepository } from '../modules/plataforma/repositories/planos.repository.js';
import { PlanosService } from '../modules/plataforma/services/planos.service.js';
import { IdDoPlanoValidator } from '../modules/plataforma/validators/id-do-plano.validator.js';
import { ListarPlanosValidator } from '../modules/plataforma/validators/listar-planos.validator.js';
import type { ControllersPlataforma } from '../modules/plataforma/plataforma.routes.js';
import type { Base } from './base.js';

/** /plataforma/planos (S2.3). */
export function montarPlataforma(base: Pick<Base, 'banco'>): ControllersPlataforma {
  const service = new PlanosService({
    banco: base.banco,
    planos: new PlanosRepository(),
    mapper: new PlanoMapper(),
    auditor: new Auditor(),
  });
  const validadores = { id: new IdDoPlanoValidator(), listar: new ListarPlanosValidator() };
  return { planos: new PlataformaPlanosController(service, validadores) };
}

/** Porta do `exigirAdminPlataforma`: relê `admin_plataforma AND ativo` a cada requisição. */
export function montarLeitorDeAdmin(base: Pick<Base, 'banco'>): AdminDaPlataformaService {
  return new AdminDaPlataformaService(base.banco, new UsuariosRepository());
}
