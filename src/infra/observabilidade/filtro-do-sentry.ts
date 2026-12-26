import type { ErrorEvent, EventHint } from '@sentry/node';
import { assinaturaDoErro, ehErroDeBanco } from './assinatura-do-erro.js';

/** Únicas chaves de `extra` que saem para o Sentry: ids, códigos, contagens e o molde da rota. */
export const EXTRAS_PERMITIDOS: ReadonlySet<string> = new Set([
  'requestId',
  'metodo',
  'caminho',
  'job',
  'varredura',
  'eventoId',
  'tipo',
  'codigo',
  'organizacaoId',
  'quantidade',
]);

function somentePermitidos(extra: ErrorEvent['extra']): ErrorEvent['extra'] {
  if (extra === undefined) return undefined;
  return Object.fromEntries(Object.entries(extra).filter(([chave]) => EXTRAS_PERMITIDOS.has(chave)));
}

/** Erro do Prisma/pg: a mensagem pode ter valores da consulta; sai só `nome código`. */
function semMensagemDeBanco(evento: ErrorEvent, original: unknown): ErrorEvent['exception'] {
  const { exception } = evento;
  if (exception?.values === undefined || !ehErroDeBanco(original)) return exception;
  const { nome, codigo } = assinaturaDoErro(original);
  const value = codigo === null ? nome : `${nome} ${codigo}`;
  return { ...exception, values: exception.values.map((valor) => ({ ...valor, value })) };
}

/** `beforeSend` do Sentry: nada de mensagem de erro de banco nem de `extra` fora da lista. */
export function filtrarEventoDoSentry(evento: ErrorEvent, dica: EventHint): ErrorEvent {
  const exception = semMensagemDeBanco(evento, dica.originalException);
  const extra = somentePermitidos(evento.extra);
  return {
    ...evento,
    ...(exception === undefined ? {} : { exception }),
    ...(extra === undefined ? {} : { extra }),
  };
}
