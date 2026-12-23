import { z } from 'zod';

const PRIMEIRO_CODIGO_DE_FALHA = 400;
const ULTIMO_CODIGO_DE_FALHA = 599;
const SEM_CODIGO = 'sem código';

/** `EAUTH`, `EENVELOPE`…: o tipo da falha no nodemailer. */
const Tipo = z.object({ code: z.string().regex(/^[A-Z_]{2,20}$/) });
/** A resposta do servidor: 4xx é passageira, 5xx é definitiva. */
const Resposta = z.object({
  responseCode: z.int().min(PRIMEIRO_CODIGO_DE_FALHA).max(ULTIMO_CODIGO_DE_FALHA),
});

/**
 * A recusa do SMTP costuma citar o endereço da pessoa, e o erro do envio vai ao log, ao rastreador e ao
 * registro do job: no lugar dele segue este, só com os códigos. Sem `cause`, de propósito.
 */
export function falhaDeEnvio(erro: unknown): Error {
  const codigos = [Tipo.safeParse(erro).data?.code, Resposta.safeParse(erro).data?.responseCode];
  const conhecidos = codigos.filter((codigo) => codigo !== undefined).join(' ');
  return new Error(`o e-mail não foi aceito (${conhecidos === '' ? SEM_CODIGO : conhecidos})`);
}
