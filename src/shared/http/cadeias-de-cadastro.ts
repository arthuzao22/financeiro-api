import type { RequestHandler } from 'express';
import type { PermissaoDaEmpresa } from '../../domain/permissoes/catalogo.js';

/** Middlewares das rotas de cadastro da empresa ativa (pessoas, plano de contas, contas). */
export interface MiddlewaresDeCadastro {
  readonly autenticar: RequestHandler;
  readonly csrf: RequestHandler;
  readonly contextoOrg: RequestHandler;
  readonly exigir: (permissao: PermissaoDaEmpresa) => RequestHandler;
  readonly idempotencia: RequestHandler;
}

/** As duas cadeias de um cadastro do núcleo. */
export interface CadeiasDeCadastro {
  readonly leitura: readonly RequestHandler[];
  readonly escrita: readonly RequestHandler[];
}

/**
 * Núcleo, sem `exigirModulo`: `autenticar → csrf → contextoOrg → exigir → idempotencia (escritas)`.
 * Leitura com `cadastros.ver`; escrita com `cadastros.gerenciar`.
 */
export function cadeiasDeCadastro(m: MiddlewaresDeCadastro): CadeiasDeCadastro {
  const base = [m.autenticar, m.csrf, m.contextoOrg];
  return {
    leitura: [...base, m.exigir('cadastros.ver')],
    escrita: [...base, m.exigir('cadastros.gerenciar'), m.idempotencia],
  };
}
