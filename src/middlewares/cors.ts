import type { RequestHandler } from 'express';

const SEM_CONTEUDO = 204;
const CACHE_DO_PREFLIGHT_S = '600';
const METODOS = 'GET,POST,PUT,PATCH,DELETE';
const CABECALHOS = 'content-type,x-csrf-token,idempotency-key';

/**
 * CORS só para o painel (copiado do ZGo): a origem exata de `WEB_ORIGEM` recebe os cabeçalhos com
 * credenciais; outra origem não recebe nada (sem `*` e sem refletir a origem) e o navegador
 * bloqueia. `Vary: Origin` em toda resposta, para nenhum cache servir a de uma origem a outra.
 */
export function permitirSoOPainel(origemDoPainel: string): RequestHandler {
  const permitida = new URL(origemDoPainel).origin;
  return (req, res, next) => {
    res.vary('Origin');
    if (req.headers.origin !== permitida) {
      next();
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', permitida);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    if (req.method !== 'OPTIONS') {
      next();
      return;
    }
    res.setHeader('Access-Control-Allow-Methods', METODOS);
    res.setHeader('Access-Control-Allow-Headers', CABECALHOS);
    res.setHeader('Access-Control-Max-Age', CACHE_DO_PREFLIGHT_S);
    res.status(SEM_CONTEUDO).end();
  };
}
