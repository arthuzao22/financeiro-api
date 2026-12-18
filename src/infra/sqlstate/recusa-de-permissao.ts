import { z } from 'zod';

/** SQLSTATE `insufficient_privilege`: RLS (WITH CHECK) ou trigger de proteção recusaram a escrita. */
const RECUSA_DE_PERMISSAO = '42501';

/** Como o Prisma 7 com o adapter-pg entrega o erro do Postgres (P2010 no SQL cru, P2039 no client). */
const ErroDoAdapter = z.object({
  meta: z.object({ driverAdapterError: z.object({ cause: z.object({ originalCode: z.string() }) }) }),
});

export function ehRecusaDePermissao(erro: unknown): boolean {
  const lido = ErroDoAdapter.safeParse(erro);
  return lido.success && lido.data.meta.driverAdapterError.cause.originalCode === RECUSA_DE_PERMISSAO;
}

/** A mensagem do Postgres que o adapter-pg guarda ao lado do SQLSTATE. */
const RecusaComMensagem = z.object({
  meta: z.object({
    driverAdapterError: z.object({
      cause: z.object({ originalCode: z.literal(RECUSA_DE_PERMISSAO), originalMessage: z.string() }),
    }),
  }),
});

/**
 * A mensagem do 42501, ou `null` (outro erro, ou 42501 sem mensagem). Separa a recusa de um gatilho
 * (o texto do `RAISE EXCEPTION`) da falha de RLS ou de GRANT (texto do próprio Postgres).
 */
export function mensagemDaRecusa(erro: unknown): string | null {
  const lido = RecusaComMensagem.safeParse(erro);
  return lido.success ? lido.data.meta.driverAdapterError.cause.originalMessage : null;
}

/**
 * Roda uma escrita e troca só o 42501 pelo erro de domínio de `emCasoDeRecusa` (qualquer outro
 * erro passa como veio). Usado dentro do callback da transação: o erro relançado sai do
 * `$transaction`, que desfaz tudo (depois de um 42501 a transação já está abortada no Postgres).
 * Caso típico: o vínculo foi suspenso entre a conferência e a escrita na sessão.
 */
export async function convertendoRecusa<T>(
  escrita: () => Promise<T>,
  emCasoDeRecusa: () => Error,
): Promise<T> {
  try {
    return await escrita();
  } catch (erro) {
    if (ehRecusaDePermissao(erro)) throw emCasoDeRecusa();
    throw erro;
  }
}
