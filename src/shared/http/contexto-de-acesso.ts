import type { Origem } from '../../domain/estados/tipos.js';
import type { Ator } from '../../domain/permissoes/ator.js';
import type { AdminDaPlataforma } from './leitor-de-admin.js';
import type { Solicitante } from './requisicao.js';

/**
 * Leitura do contexto de acesso para controllers e middlewares. A ausência é erro de programação
 * (rota montada sem `contextoOrg`/`contextoGrupo` antes): falha fechada, com 500 e o molde da rota
 * no rastreador de erros, nunca um acesso sem ator.
 */
export function atorDa(req: { ator?: Ator }): Ator {
  if (req.ator === undefined) throw new Error('rota sem contextoOrg/contextoGrupo antes de ler o ator');
  return req.ator;
}

/** Origem da ação (sempre `'painel'` numa rota); só existe depois do `contextoOrg`/`contextoGrupo`. */
export function origemDa(req: { solicitante?: Solicitante }): Origem {
  const origem = req.solicitante?.origem;
  if (origem === undefined) throw new Error('rota sem contextoOrg/contextoGrupo antes de ler a origem');
  return origem;
}

/** Grupo da leitura consolidada; só existe depois do `contextoGrupo`. */
export function grupoDa(req: { grupoId?: string }): string {
  if (req.grupoId === undefined) throw new Error('rota sem contextoGrupo antes de ler o grupo');
  return req.grupoId;
}

/** Admin da plataforma da rota /plataforma; só existe depois do `exigirAdminPlataforma`. */
export function adminDa(req: { admin?: AdminDaPlataforma }): AdminDaPlataforma {
  if (req.admin === undefined) throw new Error('rota sem exigirAdminPlataforma antes de ler o admin');
  return req.admin;
}
