import { EncerramentoPorGrupo } from '../domain/assinaturas/encerramento-por-grupo.js';
import { Encerramento } from '../domain/assinaturas/encerramento.js';
import { NovaVigencia } from '../domain/assinaturas/nova-vigencia.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { AssinaturaDaOrganizacaoController } from '../modules/assinaturas/controllers/assinatura-da-organizacao.controller.js';
import { PlataformaAssinaturasController } from '../modules/assinaturas/controllers/plataforma-assinaturas.controller.js';
import { AssinaturaDaOrganizacaoMapper } from '../modules/assinaturas/mappers/assinatura-da-organizacao.mapper.js';
import { AssinaturaDaPlataformaMapper } from '../modules/assinaturas/mappers/assinatura-da-plataforma.mapper.js';
import { AssinaturasDaPlataformaRepository } from '../modules/assinaturas/repositories/assinaturas-da-plataforma.repository.js';
import { AssinaturaDaOrganizacaoService } from '../modules/assinaturas/services/assinatura-da-organizacao.service.js';
import { AssinaturasDaPlataformaService } from '../modules/assinaturas/services/assinaturas-da-plataforma.service.js';
import { IdNaUrlValidator } from '../modules/plataforma/validators/id-na-url.validator.js';
import { montarRetiradaDoModulo } from './aprovacoes.js';
import type { Base } from './base.js';
import { montarModulosDaEmpresa } from './organizacoes.js';

export interface ControllersAssinaturas {
  /** /plataforma/{organizacoes|grupos}/:id/assinaturas. */
  readonly plataforma: PlataformaAssinaturasController;
  /** /organizacao/assinatura. */
  readonly organizacao: AssinaturaDaOrganizacaoController;
}

/**
 * Assinaturas da plataforma (S2.6, D39). Sem estado: o `GruposDaPlataformaService` (P-16) monta
 * o seu pela mesma função.
 */
export function montarAssinaturasDaPlataforma(base: Pick<Base, 'banco'>): AssinaturasDaPlataformaService {
  return new AssinaturasDaPlataformaService({
    banco: base.banco,
    assinaturas: new AssinaturasDaPlataformaRepository(),
    novaVigencia: new NovaVigencia(),
    encerramento: new Encerramento(),
    encerramentoPorGrupo: new EncerramentoPorGrupo(),
    retirada: montarRetiradaDoModulo(),
    mapper: new AssinaturaDaPlataformaMapper(),
    auditor: new Auditor(),
    agora: () => new Date(),
  });
}

/** Rotas da S2.6: as da plataforma e a leitura da empresa (RN-23, pela leitura dos módulos). */
export function montarAssinaturas(base: Pick<Base, 'banco'>): ControllersAssinaturas {
  const organizacao = new AssinaturaDaOrganizacaoService({
    cobertura: montarModulosDaEmpresa(base),
    mapper: new AssinaturaDaOrganizacaoMapper(),
  });
  return {
    plataforma: new PlataformaAssinaturasController(
      montarAssinaturasDaPlataforma(base),
      new IdNaUrlValidator(),
    ),
    organizacao: new AssinaturaDaOrganizacaoController(organizacao),
  };
}
