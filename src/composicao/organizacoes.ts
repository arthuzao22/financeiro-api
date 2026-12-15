import { ResolvedorDeAssinatura } from '../domain/assinaturas/resolvedor-de-assinatura.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { OrganizacaoController } from '../modules/organizacoes/controllers/organizacao.controller.js';
import { OrganizacaoMapper } from '../modules/organizacoes/mappers/organizacao.mapper.js';
import { AssinaturasDaEmpresaRepository } from '../modules/organizacoes/repositories/assinaturas-da-empresa.repository.js';
import { OrganizacoesRepository } from '../modules/organizacoes/repositories/organizacoes.repository.js';
import { ModulosDaEmpresaService } from '../modules/organizacoes/services/modulos-da-empresa.service.js';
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

/**
 * Leitura dos módulos ativos da empresa (S2.2, RN-23), usada pelo `contextoOrg`/`contextoGrupo` e
 * pelo /auth/me. Sem estado: cada montagem pode ter a sua.
 */
export function montarModulosDaEmpresa(base: Pick<Base, 'banco'>): ModulosDaEmpresaService {
  return new ModulosDaEmpresaService({
    banco: base.banco,
    assinaturas: new AssinaturasDaEmpresaRepository(),
    resolvedor: new ResolvedorDeAssinatura(),
    agora: () => new Date(),
  });
}
