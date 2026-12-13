import type { RequestHandler } from 'express';

/**
 * `Cache-Control: no-store` em tudo o que passa por `/api/v1` (sucesso, erro e replay
 * idempotente): sessão, permissões e dado financeiro nunca ficam no cache do navegador nem de
 * proxy. Copiado do ZGo; vai antes da autenticação, da idempotência e das rotas.
 */
export const semCache: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
};
