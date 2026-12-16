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
  /** Autocadastro novo (S2.5, D38): o link de verificação do e-mail (48 h) nasce no worker. */
  verificacaoDeCadastro: 'cadastro.verificacao_solicitada',
  /**
   * Autocadastro com e-mail que já tem conta (S2.5): o worker manda o aviso de conta existente ou,
   * se a conta ainda não tem senha e tem cadastro `auto` pendente, reenvia a verificação.
   */
  cadastroContaExistente: 'cadastro.conta_existente',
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

/**
 * Autocadastro novo (S2.5): gravado em `comTenant` da empresa recém-criada (a política do outbox
 * só aceita a empresa do contexto). O payload leva só o usuário: o job relê o cadastro pendente.
 */
export function eventoDeVerificacaoDeCadastro(usuarioId: string, organizacaoId: string): EventoDeDominio {
  return { ...eventoDoUsuario(EVENTOS_DE_AUTH.verificacaoDeCadastro, usuarioId), organizacaoId };
}

/**
 * Convite para uma empresa (S1.7, `POST /equipe/convites`): o e-mail sai pelo mesmo job, com o
 * token nascido no worker (D29). Evento da empresa (`organizacao_id` preenchido).
 */
export const EVENTO_DE_CONVITE = 'equipe.convite_enviado';

export const PayloadDeConvite = z.object({ usuarioId: z.uuid(), organizacaoId: z.uuid() });

export interface ChaveDoConvite {
  readonly usuarioId: string;
  readonly organizacaoId: string;
}

/** Agregado = o vínculo convidado; o payload leva só os ids (nunca token nem e-mail). */
export function eventoDeConvite(chave: ChaveDoConvite, vinculoId: string): EventoDeDominio {
  return {
    organizacaoId: chave.organizacaoId,
    tipo: EVENTO_DE_CONVITE,
    agregadoTipo: 'organizacao_usuario',
    agregadoId: vinculoId,
    payload: { usuarioId: chave.usuarioId, organizacaoId: chave.organizacaoId },
  };
}

/**
 * Cadastro confirmado (S2.5): o usuário do autocadastro provou o e-mail e definiu a senha. O
 * worker avisa os admins da plataforma (`notificacoes`). Payload: o usuário e a empresa pendente
 * dele (null se não há mais cadastro pendente).
 */
export const EVENTO_CADASTRO_CONFIRMADO = 'cadastro.confirmado';

export const PayloadDeCadastroConfirmado = z.object({
  usuarioId: z.uuid(),
  organizacaoId: z.uuid().nullable(),
});

export interface CadastroConfirmado {
  readonly usuarioId: string;
  readonly organizacaoId: string | null;
}

/** Sem empresa no evento: a confirmação roda em `comUsuario` (a empresa vai no payload). */
export function eventoDeCadastroConfirmado(confirmado: CadastroConfirmado): EventoDeDominio {
  return {
    organizacaoId: null,
    tipo: EVENTO_CADASTRO_CONFIRMADO,
    agregadoTipo: 'usuario',
    agregadoId: confirmado.usuarioId,
    payload: { usuarioId: confirmado.usuarioId, organizacaoId: confirmado.organizacaoId },
  };
}

/**
 * Autocadastro com documento já usado por empresa não rejeitada (S2.5): o aviso vai para o e-mail
 * informado, que pode não ter conta. É o único evento de identidade com e-mail no payload (não há
 * usuário para reler); fica no outbox e no job até o envio, como o próprio e-mail na fila do SMTP.
 */
export const EVENTO_DOCUMENTO_EXISTENTE = 'cadastro.documento_existente';

export const PayloadDeEndereco = z.object({ email: z.email() });

/** Agregado: um id novo (não há linha de banco para o pedido recusado). */
export function eventoDeDocumentoExistente(email: string, pedidoId: string): EventoDeDominio {
  return {
    organizacaoId: null,
    tipo: EVENTO_DOCUMENTO_EXISTENTE,
    agregadoTipo: 'cadastro',
    agregadoId: pedidoId,
    payload: { email },
  };
}

/** Fila do pg-boss dos e-mails de identidade. */
export const FILA_DE_EMAIL_DE_AUTH = 'auth.enviar-email';

/** Fila dos e-mails para um endereço sem usuário relido (S2.5: documento já cadastrado). */
export const FILA_DE_EMAIL_POR_ENDERECO = 'auth.enviar-email-por-endereco';

/** Qual e-mail o job por endereço monta. */
export const TIPOS_DE_EMAIL_POR_ENDERECO = ['cadastro_documento_existente'] as const;
export type TipoDeEmailPorEndereco = (typeof TIPOS_DE_EMAIL_POR_ENDERECO)[number];

export const PedidoDeEmailPorEndereco = z
  .object({ tipo: z.enum(TIPOS_DE_EMAIL_POR_ENDERECO), email: z.email() })
  .strict();

/** Qual e-mail o job monta. */
export const TIPOS_DE_EMAIL_DE_AUTH = [
  'redefinicao',
  'aviso_bloqueio',
  'convite',
  'verificacao_cadastro',
  'cadastro_conta_existente',
] as const;
export type TipoDeEmailDeAuth = (typeof TIPOS_DE_EMAIL_DE_AUTH)[number];

/** Só o convite leva a empresa; os outros tipos não. */
function empresaSoNoConvite(
  pedido: { readonly tipo: TipoDeEmailDeAuth; readonly organizacaoId?: string | undefined },
  contexto: z.RefinementCtx,
): void {
  if ((pedido.tipo === 'convite') === (pedido.organizacaoId !== undefined)) return;
  contexto.addIssue({ code: 'custom', message: 'organizacaoId só (e sempre) no convite', path: [] });
}

/** Dados do job: sem token nem e-mail (o job relê o usuário e, no convite, o vínculo). */
export const PedidoDeEmailDeAuth = z
  .object({ tipo: z.enum(TIPOS_DE_EMAIL_DE_AUTH), usuarioId: z.uuid(), organizacaoId: z.uuid().optional() })
  .strict()
  .superRefine(empresaSoNoConvite);
