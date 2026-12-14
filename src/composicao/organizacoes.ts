import { Auditor } from '../infra/auditoria/auditor.js';
import { OrganizacaoController } from '../modules/organizacoes/controllers/organizacao.controller.js';
import { OrganizacaoMapper } from '../modules/organizacoes/mappers/organizacao.mapper.js';
import { OrganizacoesRepository } from '../modules/organizacoes/repositories/organizacoes.repository.js';
import { OrganizacaoService } from '../modules/organizacoes/services/organizacao.service.js';
import type { Base } from './base.js';

/** /organizacao (S1.6). */
export function montarOrganizacoes(base: Pick<Base, 'banco'>): OrganizacaoController {
  const service = new OrganizacaoService({
    banco: base.banco,
    organizacoes: new OrganizacoesRepository(),
    mapper: new OrganizacaoMapper(),
    auditor: new Auditor(),
  });
  return new OrganizacaoController(service);
}
