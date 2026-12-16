import { z } from 'zod';

/** SQLSTATE `unique_violation`. */
const VIOLACAO_DE_UNICIDADE = '23505';

/** Como o Prisma 7 com o adapter-pg entrega o erro do Postgres (mesmo formato de `recusa-de-permissao.ts`). */
const ErroDoAdapter = z.object({
  meta: z.object({ driverAdapterError: z.object({ cause: z.object({ originalCode: z.string() }) }) }),
});

/** O Prisma também traduz a violação de unicidade do client para P2002. */
const ErroDoClient = z.object({ code: z.literal('P2002') });

/** A escrita bateu num índice único (corrida entre dois pedidos que gravam a mesma chave). */
export function ehViolacaoDeUnicidade(erro: unknown): boolean {
  if (ErroDoClient.safeParse(erro).success) return true;
  const lido = ErroDoAdapter.safeParse(erro);
  return lido.success && lido.data.meta.driverAdapterError.cause.originalCode === VIOLACAO_DE_UNICIDADE;
}
