import type { Request } from 'express';
import { ErroValidacao } from '../errors/index.js';

const HEADER_CHAVE = 'idempotency-key';
const FORMATO_CHAVE = /^[\w-]{8,100}$/;

/** A `Idempotency-Key` da requisição; ausente ou fora do formato → 400 `idempotency_key_obrigatoria`. */
export function chaveDeIdempotenciaDa(req: Request): string {
  const chave = req.header(HEADER_CHAVE) ?? '';
  if (!FORMATO_CHAVE.test(chave)) throw new ErroValidacao('idempotency_key_obrigatoria');
  return chave;
}
