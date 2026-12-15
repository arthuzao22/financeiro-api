import { Router, type RequestHandler } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { PlataformaPlanosController } from './controllers/plataforma-planos.controller.js';
import { CriarPlanoValidator } from './validators/criar-plano.validator.js';
import { EditarPlanoValidator } from './validators/editar-plano.validator.js';

export interface MiddlewaresPlataforma {
  readonly autenticar: RequestHandler;
  readonly csrf: RequestHandler;
  readonly exigirAdminPlataforma: RequestHandler;
  /** Sem empresa ativa: a chave vale para o usuário (`idempotenciaDeIdentidade`). */
  readonly idempotencia: RequestHandler;
}

export interface ControllersPlataforma {
  readonly planos: PlataformaPlanosController;
}

/**
 * /plataforma (S2.3): só o admin da plataforma, sem empresa ativa, sem permissão de empresa e sem
 * módulo do plano. `autenticar → csrf → exigirAdminPlataforma → idempotencia (escritas) → handler`.
 */
export function rotasPlataforma(c: ControllersPlataforma, m: MiddlewaresPlataforma): Router {
  const acesso = [m.autenticar, m.csrf, m.exigirAdminPlataforma];
  const escrita = [...acesso, m.idempotencia];
  return Router()
    .get('/planos', ...acesso, c.planos.listar)
    .get('/planos/:id', ...acesso, c.planos.obter)
    .post('/planos', ...escrita, comCorpo(new CriarPlanoValidator(), c.planos.criar))
    .patch('/planos/:id', ...escrita, comCorpo(new EditarPlanoValidator(), c.planos.editar));
}
