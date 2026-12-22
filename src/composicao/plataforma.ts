import { Auditor } from '../infra/auditoria/auditor.js';
import { UsuariosRepository } from '../modules/auth/repositories/usuarios.repository.js';
import { AdminDaPlataformaService } from '../modules/auth/services/admin-da-plataforma.service.js';
import type { SessoesService } from '../modules/auth/services/sessoes.service.js';
import { PlataformaGruposController } from '../modules/plataforma/controllers/plataforma-grupos.controller.js';
import { PlataformaOrganizacoesController } from '../modules/plataforma/controllers/plataforma-organizacoes.controller.js';
import { PlataformaPlanosController } from '../modules/plataforma/controllers/plataforma-planos.controller.js';
import { PlataformaSuporteController } from '../modules/plataforma/controllers/plataforma-suporte.controller.js';
import { SuporteMapper } from '../modules/plataforma/mappers/suporte.mapper.js';
import { SuporteRepository } from '../modules/plataforma/repositories/suporte.repository.js';
import { SuporteService } from '../modules/plataforma/services/suporte.service.js';
import { EmpresaDoSuporteValidator } from '../modules/plataforma/validators/empresa-do-suporte.validator.js';
import { GrupoMapper } from '../modules/plataforma/mappers/grupo.mapper.js';
import { OrganizacaoDaPlataformaMapper } from '../modules/plataforma/mappers/organizacao-da-plataforma.mapper.js';
import { PlanoMapper } from '../modules/plataforma/mappers/plano.mapper.js';
import { GruposRepository } from '../modules/plataforma/repositories/grupos.repository.js';
import { OrganizacoesDaPlataformaRepository } from '../modules/plataforma/repositories/organizacoes-da-plataforma.repository.js';
import { PlanosRepository } from '../modules/plataforma/repositories/planos.repository.js';
import { GruposDaPlataformaService } from '../modules/plataforma/services/grupos-da-plataforma.service.js';
import { OrganizacoesDaPlataformaService } from '../modules/plataforma/services/organizacoes-da-plataforma.service.js';
import { PlanosService } from '../modules/plataforma/services/planos.service.js';
import { EmpresaDoGrupoValidator } from '../modules/plataforma/validators/empresa-do-grupo.validator.js';
import { GestorDoGrupoValidator } from '../modules/plataforma/validators/gestor-do-grupo.validator.js';
import { IdDoPlanoValidator } from '../modules/plataforma/validators/id-do-plano.validator.js';
import { IdNaUrlValidator } from '../modules/plataforma/validators/id-na-url.validator.js';
import { ListarGruposValidator } from '../modules/plataforma/validators/listar-grupos.validator.js';
import { ListarOrganizacoesValidator } from '../modules/plataforma/validators/listar-organizacoes.validator.js';
import { ListarPlanosValidator } from '../modules/plataforma/validators/listar-planos.validator.js';
import type { ControllersPlataforma } from '../modules/plataforma/plataforma.routes.js';
import { montarRetiradaDoModulo } from './aprovacoes.js';
import { montarAssinaturasDaPlataforma } from './assinaturas.js';
import type { Base } from './base.js';
import { montarConvidador } from './equipe.js';
import { montarCopiaDoModelo } from './plano-de-contas.js';

function montarPlanos(base: Pick<Base, 'banco'>): PlataformaPlanosController {
  const service = new PlanosService({
    banco: base.banco,
    planos: new PlanosRepository(),
    retirada: montarRetiradaDoModulo(),
    mapper: new PlanoMapper(),
    auditor: new Auditor(),
  });
  const validadores = { id: new IdDoPlanoValidator(), listar: new ListarPlanosValidator() };
  return new PlataformaPlanosController(service, validadores);
}

function montarOrganizacoesDaPlataforma(
  base: Pick<Base, 'banco'>,
  sessoes: SessoesService,
): PlataformaOrganizacoesController {
  const service = new OrganizacoesDaPlataformaService({
    banco: base.banco,
    organizacoes: new OrganizacoesDaPlataformaRepository(),
    convidador: montarConvidador(),
    sessoes,
    planoDeContas: montarCopiaDoModelo(),
    mapper: new OrganizacaoDaPlataformaMapper(),
    auditor: new Auditor(),
  });
  const validadores = { id: new IdNaUrlValidator(), listar: new ListarOrganizacoesValidator() };
  return new PlataformaOrganizacoesController(service, validadores);
}

function montarGruposDaPlataforma(base: Pick<Base, 'banco'>): PlataformaGruposController {
  const service = new GruposDaPlataformaService({
    banco: base.banco,
    grupos: new GruposRepository(),
    mapper: new GrupoMapper(),
    auditor: new Auditor(),
    assinaturas: montarAssinaturasDaPlataforma(base),
    retirada: montarRetiradaDoModulo(),
  });
  const validadores = {
    id: new IdNaUrlValidator(),
    empresa: new EmpresaDoGrupoValidator(),
    gestor: new GestorDoGrupoValidator(),
    listar: new ListarGruposValidator(),
  };
  return new PlataformaGruposController(service, validadores);
}

function montarSuporte(base: Pick<Base, 'banco'>): PlataformaSuporteController {
  const service = new SuporteService({
    banco: base.banco,
    suporte: new SuporteRepository(),
    mapper: new SuporteMapper(),
    auditor: new Auditor(),
  });
  return new PlataformaSuporteController(service, new EmpresaDoSuporteValidator());
}

/**
 * /plataforma: planos (S2.3), empresas e grupos (S2.4b), suporte (S2.9). A suspensão da empresa derruba as sessões
 * pelo service do auth; o convite do primeiro admin, pelo convidador da equipe; a cópia do plano de
 * contas da empresa que passa a existir, pelo service do plano-de-contas (S3.3).
 */
export function montarPlataforma(base: Pick<Base, 'banco'>, sessoes: SessoesService): ControllersPlataforma {
  return {
    planos: montarPlanos(base),
    organizacoes: montarOrganizacoesDaPlataforma(base, sessoes),
    grupos: montarGruposDaPlataforma(base),
    suporte: montarSuporte(base),
  };
}

/** Porta do `exigirAdminPlataforma`: relê `admin_plataforma AND ativo` a cada requisição. */
export function montarLeitorDeAdmin(base: Pick<Base, 'banco'>): AdminDaPlataformaService {
  return new AdminDaPlataformaService(base.banco, new UsuariosRepository());
}
