// Campos que os middlewares acrescentam à requisição do Express.
// A sessão, o ator e o admin da plataforma entram com o módulo de identidade (S1).
declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
  }
}

export {};
