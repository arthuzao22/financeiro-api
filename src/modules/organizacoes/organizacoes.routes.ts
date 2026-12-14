import { Router, type RequestHandler } from 'express';
import type { PermissaoDaEmpresa } from '../../domain/permissoes/catalogo.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { OrganizacaoController } from './controllers/organizacao.controller.js';
import { AtualizarOrganizacaoValidator } from './validators/atualizar-organizacao.validator.js';

export interface MiddlewaresOrganizacao {
  readonly autenticar: RequestHandler;
  readonly csrf: RequestHandler;
  readonly contextoOrg: RequestHandler;
  readonly exigir: (permissao: PermissaoDaEmpresa) => RequestHandler;
  readonly idempotencia: RequestHandler;
}

/**
 * /organizacao (núcleo; `exigirModulo` entra na S2.2). Leitura para todo vínculo ativo, sem
 * permissão própria no catálogo (`docs/02` §6.1); alteração só com `organizacao.gerenciar`.
 */
export function rotasOrganizacao(c: OrganizacaoController, m: MiddlewaresOrganizacao): Router {
  const atualizar = comCorpo(new AtualizarOrganizacaoValidator(), c.atualizar);
  return Router()
    .get('/', m.autenticar, m.csrf, m.contextoOrg, c.obter)
    .patch(
      '/',
      m.autenticar,
      m.csrf,
      m.contextoOrg,
      m.exigir('organizacao.gerenciar'),
      m.idempotencia,
      atualizar,
    );
}
