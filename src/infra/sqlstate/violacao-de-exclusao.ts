import { z } from 'zod';

/** SQLSTATE `exclusion_violation` (exclusion constraint, como a de vigência das assinaturas). */
const VIOLACAO_DE_EXCLUSAO = '23P01';

/** Como o Prisma 7 com o adapter-pg entrega o erro do Postgres (mesmo formato de `recusa-de-permissao.ts`). */
const ErroDoAdapter = z.object({
  meta: z.object({ driverAdapterError: z.object({ cause: z.object({ originalCode: z.string() }) }) }),
});

export function ehViolacaoDeExclusao(erro: unknown): boolean {
  const lido = ErroDoAdapter.safeParse(erro);
  return lido.success && lido.data.meta.driverAdapterError.cause.originalCode === VIOLACAO_DE_EXCLUSAO;
}

const ComMensagem = z.object({
  meta: z.object({ driverAdapterError: z.object({ cause: z.object({ originalMessage: z.string() }) }) }),
});

/** A mensagem do 23P01 (o nome da constraint, sem os valores), só o código se não veio, ou `null` (outro erro). */
export function mensagemDaExclusao(erro: unknown): string | null {
  if (!ehViolacaoDeExclusao(erro)) return null;
  return (
    ComMensagem.safeParse(erro).data?.meta.driverAdapterError.cause.originalMessage ?? VIOLACAO_DE_EXCLUSAO
  );
}

/**
 * Roda uma escrita e troca só o 23P01 pelo erro de `emCasoDeViolacao` (os outros passam como
 * vieram). O erro relançado sai do `$transaction`, que desfaz tudo.
 */
export async function convertendoExclusao<T>(
  escrita: () => Promise<T>,
  emCasoDeViolacao: () => Error,
): Promise<T> {
  try {
    return await escrita();
  } catch (erro) {
    if (ehViolacaoDeExclusao(erro)) throw emCasoDeViolacao();
    throw erro;
  }
}
