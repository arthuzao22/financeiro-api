import { Router, type RequestHandler } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { PlataformaGruposController } from './controllers/plataforma-grupos.controller.js';
import type { PlataformaOrganizacoesController } from './controllers/plataforma-organizacoes.controller.js';
import type { PlataformaPlanosController } from './controllers/plataforma-planos.controller.js';
import type { PlataformaSuporteController } from './controllers/plataforma-suporte.controller.js';
import { CriarGrupoValidator } from './validators/criar-grupo.validator.js';
import { CriarOrganizacaoValidator } from './validators/criar-organizacao.validator.js';
import { ConsultaDeSuporteValidator } from './validators/consulta-de-suporte.validator.js';
import { CriarPlanoValidator } from './validators/criar-plano.validator.js';
import { EditarPlanoValidator } from './validators/editar-plano.validator.js';
import { IncluirEmpresaValidator } from './validators/incluir-empresa.validator.js';
import { JustificativaDaOrganizacaoValidator } from './validators/justificativa-da-organizacao.validator.js';
import { NomearGestorValidator } from './validators/nomear-gestor.validator.js';
import { VersaoDaOrganizacaoValidator } from './validators/versao-da-organizacao.validator.js';

export interface MiddlewaresPlataforma {
  readonly autenticar: RequestHandler;
  readonly csrf: RequestHandler;
  readonly exigirAdminPlataforma: RequestHandler;
  /** 2FA do admin (S2.4a, D36): logo depois do `exigirAdminPlataforma`. */
  readonly exigirSegundoFator: RequestHandler;
  /** Sem empresa ativa: a chave vale para o usuário (`idempotenciaDeIdentidade`). */
  readonly idempotencia: RequestHandler;
}

export interface ControllersPlataforma {
  readonly planos: PlataformaPlanosController;
  /** Empresas (S2.4b). */
  readonly organizacoes: PlataformaOrganizacoesController;
  /** Grupos econômicos (S2.4b). */
  readonly grupos: PlataformaGruposController;
  /** Leitura de suporte de uma empresa, com motivo e auditoria (S2.9). */
  readonly suporte: PlataformaSuporteController;
}

/** As duas cadeias: leitura (`acesso`) e escrita (`acesso` + idempotência). */
interface Cadeias {
  readonly acesso: readonly RequestHandler[];
  readonly escrita: readonly RequestHandler[];
}

/** /plataforma/organizacoes (S2.4b). */
function rotasDasOrganizacoes(c: PlataformaOrganizacoesController, m: Cadeias): Router {
  const { acesso, escrita } = m;
  const versao = new VersaoDaOrganizacaoValidator();
  const justificativa = new JustificativaDaOrganizacaoValidator();
  return Router()
    .get('/', ...acesso, c.listar)
    .get('/:id', ...acesso, c.obter)
    .post('/', ...escrita, comCorpo(new CriarOrganizacaoValidator(), c.criar))
    .post('/:id/aprovar', ...escrita, comCorpo(versao, c.aprovar))
    .post('/:id/rejeitar', ...escrita, comCorpo(justificativa, c.rejeitar))
    .post('/:id/suspender', ...escrita, comCorpo(justificativa, c.suspender))
    .post('/:id/reativar', ...escrita, comCorpo(versao, c.reativar))
    .post('/:id/convite', ...escrita, c.reenviarConvite);
}

/** /plataforma/grupos (S2.4b). */
function rotasDosGrupos(c: PlataformaGruposController, m: Cadeias): Router {
  const { acesso, escrita } = m;
  return Router()
    .get('/', ...acesso, c.listar)
    .get('/:id', ...acesso, c.obter)
    .post('/', ...escrita, comCorpo(new CriarGrupoValidator(), c.criar))
    .post('/:id/empresas', ...escrita, comCorpo(new IncluirEmpresaValidator(), c.incluirEmpresa))
    .delete('/:id/empresas/:organizacaoId', ...escrita, c.retirarEmpresa)
    .post('/:id/gestores', ...escrita, comCorpo(new NomearGestorValidator(), c.nomearGestor))
    .delete('/:id/gestores/:usuarioId', ...escrita, c.destituirGestor);
}

/**
 * /plataforma/suporte/:organizacaoId (S2.9, D42): leitura por POST, com o motivo no corpo (fora da
 * URL) e o CSRF da cadeia. Sem idempotência: é leitura, e cada consulta grava a própria auditoria.
 */
function rotasDoSuporte(c: PlataformaSuporteController, acesso: readonly RequestHandler[]): Router {
  const consulta = new ConsultaDeSuporteValidator();
  return Router()
    .post('/:organizacaoId/equipe', ...acesso, comCorpo(consulta, c.equipe))
    .post('/:organizacaoId/arquivos', ...acesso, comCorpo(consulta, c.arquivos));
}

/**
 * /plataforma (S2.3): só o admin da plataforma, sem empresa ativa, sem permissão de empresa e sem
 * módulo do plano. `autenticar → csrf → exigirAdminPlataforma → exigirSegundoFator (S2.4a) →
 * idempotencia (escritas) → handler`.
 */
export function rotasPlataforma(c: ControllersPlataforma, m: MiddlewaresPlataforma): Router {
  const acesso = [m.autenticar, m.csrf, m.exigirAdminPlataforma, m.exigirSegundoFator];
  const escrita = [...acesso, m.idempotencia];
  return Router()
    .get('/planos', ...acesso, c.planos.listar)
    .get('/planos/:id', ...acesso, c.planos.obter)
    .post('/planos', ...escrita, comCorpo(new CriarPlanoValidator(), c.planos.criar))
    .patch('/planos/:id', ...escrita, comCorpo(new EditarPlanoValidator(), c.planos.editar))
    .use('/organizacoes', rotasDasOrganizacoes(c.organizacoes, { acesso, escrita }))
    .use('/grupos', rotasDosGrupos(c.grupos, { acesso, escrita }))
    .use('/suporte', rotasDoSuporte(c.suporte, acesso));
}
