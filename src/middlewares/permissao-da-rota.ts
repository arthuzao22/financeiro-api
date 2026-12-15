import type { RequestHandler } from 'express';
import type { Permissao } from '../domain/permissoes/catalogo.js';
import type { Modulo } from '../domain/permissoes/modulos.js';

/**
 * Ordem obrigatória dos papéis na cadeia de acesso de uma rota de empresa: `contexto`
 * (`contextoOrg`/`contextoGrupo`) → `modulo` (`exigirModulo`, S2.2) → `exigir` → `idempotencia`
 * → handler. O teste do catálogo (`permissoes-das-rotas`) confere esta ordem.
 */
export const ORDEM_DOS_PAPEIS = Object.freeze(['contexto', 'modulo', 'exigir', 'idempotencia'] as const);

export type PapelDoMiddleware = (typeof ORDEM_DOS_PAPEIS)[number];

const papeis = new WeakMap<object, PapelDoMiddleware>();
const exigidas = new WeakMap<object, Permissao>();
const modulos = new WeakMap<object, Modulo>();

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

/** Marca o middleware como a conferência do `modulo` (`exigirModulo`). */
export function registrarModulo(manipulador: RequestHandler, modulo: Modulo): RequestHandler {
  modulos.set(manipulador, modulo);
  return manipulador;
}

/**
 * Módulo que o middleware confere, ou `undefined`. Serve ao teste do catálogo: rota com `modulo`
 * fora dos sempre ativos precisa ter o `exigirModulo` do mesmo módulo na cadeia.
 */
export function moduloExigidoPor(manipulador: unknown): Modulo | undefined {
  if (typeof manipulador !== 'function') return undefined;
  return modulos.get(manipulador);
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
