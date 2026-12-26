import { BlobError } from '@vercel/blob';
import { z } from 'zod';

/** O que se registra de uma falha do storage: só valores de formato conhecido, nunca o texto do erro. */
export interface DiagnosticoDaFalha {
  readonly classe: string;
  /** Os 3 dígitos do status, quando o storage respondeu com erro. */
  readonly statusHttp: string | null;
  /** O código da rede (`ECONNRESET`, `UND_ERR_SOCKET`...). */
  readonly causa: string | null;
}

const CLASSES_CONHECIDAS: readonly string[] = ['TimeoutError', 'AbortError', 'TypeError'];
/** A mensagem do `get` do SDK; o resto dela é descartado. */
const STATUS_NA_MENSAGEM = /Failed to fetch blob: (\d{3})\b/;
const ComCausa = z.object({ cause: z.object({ code: z.string().regex(/^[A-Z0-9_]+$/) }) });

const nomeConhecido = (erro: unknown): string =>
  CLASSES_CONHECIDAS.find((nome) => erro instanceof Error && erro.name === nome) ?? 'outra';

export function diagnosticoDaFalha(erro: unknown): DiagnosticoDaFalha {
  const doSdk = erro instanceof BlobError;
  const [, statusHttp = null] = (doSdk ? STATUS_NA_MENSAGEM.exec(erro.message) : null) ?? [];
  const causa = ComCausa.safeParse(erro).data?.cause.code ?? null;
  return { classe: doSdk ? 'BlobError' : nomeConhecido(erro), statusHttp, causa };
}
