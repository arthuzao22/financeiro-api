import { Auditor } from '../infra/auditoria/auditor.js';
import { ModeloDaPlataformaController } from '../modules/plano-de-contas/controllers/modelo-da-plataforma.controller.js';
import { ModeloMapper } from '../modules/plano-de-contas/mappers/modelo.mapper.js';
import { CategoriasRepository } from '../modules/plano-de-contas/repositories/categorias.repository.js';
import { LinhasDreRepository } from '../modules/plano-de-contas/repositories/linhas-dre.repository.js';
import { ModeloRepository } from '../modules/plano-de-contas/repositories/modelo.repository.js';
import { CopiaDoModeloService } from '../modules/plano-de-contas/services/copia-do-modelo.service.js';
import { ModeloDaPlataformaService } from '../modules/plano-de-contas/services/modelo-da-plataforma.service.js';
import type { Base } from './base.js';

/** /plataforma/modelo-plano-de-contas (S3.2, D44). */
export function montarModeloDaPlataforma(base: Pick<Base, 'banco'>): ModeloDaPlataformaController {
  const service = new ModeloDaPlataformaService({
    banco: base.banco,
    modelo: new ModeloRepository(),
    mapper: new ModeloMapper(),
    auditor: new Auditor(),
  });
  return new ModeloDaPlataformaController(service);
}

/** A cópia do modelo para a empresa (S3.3), usada pela plataforma (criar, aprovar) e pelo seed local. */
export function montarCopiaDoModelo(): CopiaDoModeloService {
  return new CopiaDoModeloService({
    modelo: new ModeloRepository(),
    linhas: new LinhasDreRepository(),
    categorias: new CategoriasRepository(),
    auditor: new Auditor(),
  });
}
