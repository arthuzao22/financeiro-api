import { Router, type RequestHandler } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { NotificacoesController } from './controllers/notificacoes.controller.js';
import { MarcarTodasValidator } from './validators/marcar-todas.validator.js';

export interface MiddlewaresNotificacoes {
  readonly autenticar: RequestHandler;
  readonly csrf: RequestHandler;
  /** Admin da plataforma ativo: 2FA confirmado na sessão (D36, P-19); os demais passam direto. */
  readonly exigirSegundoFatorSeAdmin: RequestHandler;
  /** Sem empresa ativa (`exigeEmpresa: false`): a chave vale para o usuário (e a empresa, se houver). */
  readonly idempotenciaDeIdentidade: RequestHandler;
}

/**
 * /notificacoes (núcleo, S2.8). Rotas do próprio usuário: basta a sessão, sem `contextoOrg` (o
 * admin da plataforma sem empresa lê as dele), sem `exigirModulo` e sem `exigir`. As marcações
 * usam sessão + CSRF + idempotência de identidade; repetir sem a chave também não muda o `lida_em`.
 * O admin da plataforma só lê e marca com o 2FA confirmado na sessão, como no `/plataforma`.
 */
export function rotasNotificacoes(c: NotificacoesController, m: MiddlewaresNotificacoes): Router {
  const leitura = [m.autenticar, m.exigirSegundoFatorSeAdmin];
  const escrita = [m.autenticar, m.csrf, m.exigirSegundoFatorSeAdmin, m.idempotenciaDeIdentidade];
  return Router()
    .get('/', ...leitura, c.listar)
    .get('/contagem', ...leitura, c.contar)
    .post('/lidas', ...escrita, comCorpo(new MarcarTodasValidator(), c.marcarTodas))
    .post('/:id/lida', ...escrita, c.marcarLida);
}
