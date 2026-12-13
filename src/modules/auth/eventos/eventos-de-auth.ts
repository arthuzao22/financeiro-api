import { z } from 'zod';
import type { EventoDeDominio } from '../../../infra/outbox/outbox-publisher.js';

/**
 * Eventos de identidade que viram e-mail. O worker os leva do outbox para o job
 * `auth.enviar-email` (pg-boss, com retentativa: entrega **pelo menos uma vez**). O payload leva
 * só o id do usuário: o token do link nasce no job e nunca fica gravado em claro.
 */
export const EVENTOS_DE_AUTH = {
  /** `POST /auth/esqueci-senha` com e-mail de usuário ativo. */
  redefinicaoSolicitada: 'auth.redefinicao_solicitada',
  /** A 5ª falha seguida de login bloqueou a conta (D28). */
  contaBloqueada: 'auth.conta_bloqueada',
} as const;

export type TipoDeEventoDeAuth = (typeof EVENTOS_DE_AUTH)[keyof typeof EVENTOS_DE_AUTH];

export const PayloadDeUsuario = z.object({ usuarioId: z.uuid() });

/** Sem empresa (`organizacao_id` nulo): identidade é global. */
export function eventoDoUsuario(tipo: TipoDeEventoDeAuth, usuarioId: string): EventoDeDominio {
  return {
    organizacaoId: null,
    tipo,
    agregadoTipo: 'usuario',
    agregadoId: usuarioId,
    payload: { usuarioId },
  };
}

/** Fila do pg-boss dos e-mails de identidade. */
export const FILA_DE_EMAIL_DE_AUTH = 'auth.enviar-email';

/** Qual e-mail o job monta. */
export const TIPOS_DE_EMAIL_DE_AUTH = ['redefinicao', 'aviso_bloqueio'] as const;
export type TipoDeEmailDeAuth = (typeof TIPOS_DE_EMAIL_DE_AUTH)[number];

/** Dados do job: sem token nem e-mail (o job relê o usuário). */
export const PedidoDeEmailDeAuth = z
  .object({ tipo: z.enum(TIPOS_DE_EMAIL_DE_AUTH), usuarioId: z.uuid() })
  .strict();
