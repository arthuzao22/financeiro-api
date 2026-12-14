import { Router, type RequestHandler } from 'express';
import type { PermissaoDaEmpresa } from '../../domain/permissoes/catalogo.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { EquipeController } from './controllers/equipe.controller.js';
import { AlterarMembroValidator } from './validators/alterar-membro.validator.js';
import { ConvidarValidator } from './validators/convidar.validator.js';
import { VersaoDoMembroValidator } from './validators/versao-do-membro.validator.js';

export interface MiddlewaresEquipe {
  readonly autenticar: RequestHandler;
  readonly csrf: RequestHandler;
  readonly contextoOrg: RequestHandler;
  readonly exigir: (permissao: PermissaoDaEmpresa) => RequestHandler;
  readonly idempotencia: RequestHandler;
}

/**
 * /equipe (núcleo; `exigirModulo` entra na S2.2). Todas as rotas exigem `equipe.gerenciar`
 * (D32 (g), (j)): `autenticar → csrf → contextoOrg → exigir → idempotencia (escritas) → handler`.
 */
export function rotasEquipe(c: EquipeController, m: MiddlewaresEquipe): Router {
  const acesso = [m.autenticar, m.csrf, m.contextoOrg, m.exigir('equipe.gerenciar')];
  const escrita = [...acesso, m.idempotencia];
  const versao = new VersaoDoMembroValidator();
  return Router()
    .get('/', ...acesso, c.listar)
    .post('/convites', ...escrita, comCorpo(new ConvidarValidator(), c.convidar))
    .patch('/:id', ...escrita, comCorpo(new AlterarMembroValidator(), c.alterar))
    .post('/:id/suspender', ...escrita, comCorpo(versao, c.suspender))
    .post('/:id/reativar', ...escrita, comCorpo(versao, c.reativar));
}
