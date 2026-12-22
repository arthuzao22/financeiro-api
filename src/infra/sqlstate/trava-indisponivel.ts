import { z } from 'zod';

/** SQLSTATE `lock_not_available`: a espera por uma trava passou do `lock_timeout`. */
const TRAVA_INDISPONIVEL = '55P03';

/** Como o Prisma 7 com o adapter-pg entrega o erro do Postgres (mesmo formato de `recusa-de-permissao.ts`). */
const ErroDoAdapter = z.object({
  meta: z.object({ driverAdapterError: z.object({ cause: z.object({ originalCode: z.string() }) }) }),
});

export function ehTravaIndisponivel(erro: unknown): boolean {
  const lido = ErroDoAdapter.safeParse(erro);
  return lido.success && lido.data.meta.driverAdapterError.cause.originalCode === TRAVA_INDISPONIVEL;
}

/**
 * Roda a espera por uma trava e troca só o 55P03 pelo erro de `emCasoDeEspera` (os outros passam como
 * vieram). O erro relançado sai do `$transaction`, que desfaz tudo.
 */
export async function convertendoTravaIndisponivel<T>(
  espera: () => Promise<T>,
  emCasoDeEspera: () => Error,
): Promise<T> {
  try {
    return await espera();
  } catch (erro) {
    if (ehTravaIndisponivel(erro)) throw emCasoDeEspera();
    throw erro;
  }
}
