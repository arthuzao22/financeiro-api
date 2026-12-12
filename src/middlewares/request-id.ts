import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import '../shared/http/requisicao.js';

const CABECALHO = 'x-request-id';
const FORMATO_ACEITO = /^[\w-]{8,64}$/;

/** Usa o id enviado pelo cliente (se seguro) ou gera um. Volta no cabeçalho da resposta. */
export function requestId(): RequestHandler {
  return (req, res, next) => {
    const recebido = req.header(CABECALHO);
    req.requestId = recebido !== undefined && FORMATO_ACEITO.test(recebido) ? recebido : randomUUID();
    res.setHeader(CABECALHO, req.requestId);
    next();
  };
}
