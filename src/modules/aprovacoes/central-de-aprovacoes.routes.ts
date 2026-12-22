import { Router, type RequestHandler } from 'express';
import type { Modulo } from '../../domain/permissoes/modulos.js';
import type { MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { CentralDeAprovacoesController } from './controllers/central-de-aprovacoes.controller.js';
import { AprovarSolicitacaoValidator } from './validators/aprovar-solicitacao.validator.js';
import { RejeitarSolicitacaoValidator } from './validators/rejeitar-solicitacao.validator.js';

export interface MiddlewaresDaCentral extends MiddlewaresDeCadastro {
  /** 30 decisões por minuto por usuário na empresa ativa (depois do `exigir`, antes da idempotência). */
  readonly limitarEscritaDeAprovacoes: readonly RequestHandler[];
  readonly exigirModulo: (modulo: Modulo) => RequestHandler;
}

/**
 * /aprovacoes (S5.5b): `autenticar → csrf → contextoOrg → exigirModulo('aprovacoes') →
 * exigir('titulos.aprovar') → limite → idempotencia`. O módulo é o efetivo: assinatura vencida com
 * título aguardando ainda decide (S5.4c). Monte depois de `/aprovacoes/regras`.
 */
export function rotasCentralDeAprovacoes(c: CentralDeAprovacoesController, m: MiddlewaresDaCentral): Router {
  const escrita = [
    m.autenticar,
    m.csrf,
    m.contextoOrg,
    m.exigirModulo('aprovacoes'),
    m.exigir('titulos.aprovar'),
    ...m.limitarEscritaDeAprovacoes,
    m.idempotencia,
  ];
  return Router()
    .post('/:id/aprovar', ...escrita, comCorpo(new AprovarSolicitacaoValidator(), c.aprovar))
    .post('/:id/rejeitar', ...escrita, comCorpo(new RejeitarSolicitacaoValidator(), c.rejeitar));
}
