import type { RequestHandler } from 'express';
import type { Permissao } from '../domain/permissoes/catalogo.js';

/**
 * Papel de um middleware na cadeia de acesso de uma rota de empresa:
 * `contexto` (`contextoOrg`/`contextoGrupo`) → `exigir` → `idempotencia` → handler.
 */
export type PapelDoMiddleware = 'contexto' | 'exigir' | 'idempotencia';

const papeis = new WeakMap<object, PapelDoMiddleware>();
const exigidas = new WeakMap<object, Permissao>();

/** Marca o papel do middleware na cadeia (para o teste do catálogo conferir a ordem). */
export function registrarPapel(manipulador: RequestHandler, papel: PapelDoMiddleware): RequestHandler {
  papeis.set(manipulador, papel);
  return manipulador;
}

/** Marca o middleware como a conferência de `permissao` (`exigir`, `contextoGrupo`). */
export function registrarPermissao(manipulador: RequestHandler, permissao: Permissao): RequestHandler {
  exigidas.set(manipulador, permissao);
  return manipulador;
}

/** Papel do middleware na cadeia de acesso, ou `undefined` se não for um deles. */
export function papelDoMiddleware(manipulador: unknown): PapelDoMiddleware | undefined {
  if (typeof manipulador !== 'function') return undefined;
  return papeis.get(manipulador);
}

/**
 * Permissão que o middleware confere, ou `undefined` se ele não confere nenhuma. Serve ao teste do
 * catálogo: percorre a pilha de cada rota do Express e compara com o `permissao` do contrato
 * (rota que declara permissão precisa ter a conferência na cadeia).
 */
export function permissaoExigidaPor(manipulador: unknown): Permissao | undefined {
  if (typeof manipulador !== 'function') return undefined;
  return exigidas.get(manipulador);
}
