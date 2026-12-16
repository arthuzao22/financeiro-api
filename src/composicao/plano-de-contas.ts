import { Auditor } from '../infra/auditoria/auditor.js';
import { ModeloDaPlataformaController } from '../modules/plano-de-contas/controllers/modelo-da-plataforma.controller.js';
import { ModeloMapper } from '../modules/plano-de-contas/mappers/modelo.mapper.js';
import { ModeloRepository } from '../modules/plano-de-contas/repositories/modelo.repository.js';
import { ModeloDaPlataformaService } from '../modules/plano-de-contas/services/modelo-da-plataforma.service.js';
import type { Base } from './base.js';

/** /plataforma/modelo-plano-de-contas (S3.2, D44). A cópia para a empresa (S3.3) reaproveita o repository. */
export function montarModeloDaPlataforma(base: Pick<Base, 'banco'>): ModeloDaPlataformaController {
  const service = new ModeloDaPlataformaService({
    banco: base.banco,
    modelo: new ModeloRepository(),
    mapper: new ModeloMapper(),
    auditor: new Auditor(),
  });
  return new ModeloDaPlataformaController(service);
}
