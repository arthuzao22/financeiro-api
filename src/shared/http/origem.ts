import type { Request } from 'express';
import './requisicao.js';

/** De onde veio a requisição: vai para a auditoria e para as sessões. */
export interface OrigemRequisicao {
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly requestId: string | null;
}

export function origemDa(req: Request): OrigemRequisicao {
  return { ip: req.ip ?? null, userAgent: req.header('user-agent') ?? null, requestId: req.requestId };
}
