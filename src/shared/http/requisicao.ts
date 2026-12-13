import type { Request } from 'express';

/**
 * Quem fez a requisição, no mínimo que a infraestrutura transversal (idempotência) precisa.
 * Quem preenche é o módulo de identidade (S1: `autenticar` + `contextoOrg`); a sessão e o `Ator`
 * completos chegam junto e satisfazem esta forma.
 */
export interface Solicitante {
  readonly usuarioId: string;
  /** Empresa ativa da sessão (null antes de escolher uma ou nas rotas sem empresa). */
  readonly organizacaoId: string | null;
}

/** Sessão web válida (cookie `sid`), preenchida pelo `autenticar` (S1.3). */
export interface SessaoAutenticada {
  readonly id: string;
  readonly usuarioId: string;
  /** Empresa ativa, com vínculo ativo conferido pelo `autenticar`; null antes de escolher uma. */
  readonly organizacaoAtivaId: string | null;
}

// Campos que os middlewares acrescentam à requisição do Express.
// O ator (permissões) entra com o `contextoOrg` (S1.5).
declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
    /** Preenchido pelo `autenticar` (S1.3); ausente em rota pública. */
    solicitante?: Solicitante;
    /** Preenchida pelo `autenticar` (S1.3); ausente em rota pública. */
    sessao?: SessaoAutenticada;
  }
}

/** Parâmetros de rota (`:id`...): o Express sempre os entrega como texto. */
export type ParametrosDeRota = Record<string, string>;

/**
 * Requisição tipada pelo corpo e pelos parâmetros de rota. O tipo só descreve: quem garante o
 * formato em tempo de execução é o `ValidadorEntrada` da ação (`comCorpo`).
 */
export type Requisicao<Corpo = unknown, Params extends ParametrosDeRota = ParametrosDeRota> = Request<
  Params,
  unknown,
  Corpo
>;
