import type { Request } from 'express';

// Campos que os middlewares acrescentam à requisição do Express.
// A sessão, o ator e o admin da plataforma entram com o módulo de identidade (S1).
declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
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
