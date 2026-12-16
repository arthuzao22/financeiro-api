import { PlataformaAuditoriaController } from '../modules/auditoria/controllers/plataforma-auditoria.controller.js';
import { RegistroDeAuditoriaMapper } from '../modules/auditoria/mappers/registro-de-auditoria.mapper.js';
import { AuditoriaRepository } from '../modules/auditoria/repositories/auditoria.repository.js';
import { AuditoriaDaPlataformaService } from '../modules/auditoria/services/auditoria-da-plataforma.service.js';
import { ListarAuditoriaValidator } from '../modules/auditoria/validators/listar-auditoria.validator.js';
import type { Base } from './base.js';

/** /plataforma/auditoria (S2.9, D42). O repository e o mapper servem também à auditoria da empresa (S11.5). */
export function montarAuditoria(base: Pick<Base, 'banco'>): PlataformaAuditoriaController {
  const service = new AuditoriaDaPlataformaService(
    base.banco,
    new AuditoriaRepository(),
    new RegistroDeAuditoriaMapper(),
  );
  return new PlataformaAuditoriaController(service, new ListarAuditoriaValidator());
}
