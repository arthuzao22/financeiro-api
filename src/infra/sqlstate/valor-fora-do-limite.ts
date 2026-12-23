import { z } from 'zod';

/** SQLSTATE `numeric_value_out_of_range`: o número não cabe na coluna (dinheiro é `numeric(15,2)`). */
const VALOR_FORA_DO_LIMITE = '22003';

/** Como o Prisma 7 com o adapter-pg entrega o erro do Postgres (mesmo formato de `recusa-de-permissao.ts`). */
const ErroDoAdapter = z.object({
  meta: z.object({ driverAdapterError: z.object({ cause: z.object({ originalCode: z.string() }) }) }),
});

export function ehValorForaDoLimite(erro: unknown): boolean {
  const lido = ErroDoAdapter.safeParse(erro);
  return lido.success && lido.data.meta.driverAdapterError.cause.originalCode === VALOR_FORA_DO_LIMITE;
}

/**
 * Roda uma escrita e troca só o 22003 pelo erro de `emCasoDeEstouro` (os outros passam como vieram). O
 * erro relançado sai do `$transaction`, que desfaz tudo.
 */
export async function convertendoForaDoLimite<T>(
  escrita: () => Promise<T>,
  emCasoDeEstouro: () => Error,
): Promise<T> {
  try {
    return await escrita();
  } catch (erro) {
    if (ehValorForaDoLimite(erro)) throw emCasoDeEstouro();
    throw erro;
  }
}
