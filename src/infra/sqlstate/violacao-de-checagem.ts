import { z } from 'zod';

/** SQLSTATE `check_violation` (CHECK, ou gatilho que recusa com `ERRCODE = '23514'`). */
const VIOLACAO_DE_CHECAGEM = '23514';

/**
 * Como o Prisma 7 com o adapter-pg entrega o 23514: o adapter não repassa o `CONSTRAINT` do erro
 * (só o faz no 23505, 23503 e 23001), mas guarda a mensagem do Postgres.
 */
const ErroDeChecagem = z.object({
  meta: z.object({
    driverAdapterError: z.object({
      cause: z.object({ originalCode: z.literal(VIOLACAO_DE_CHECAGEM), originalMessage: z.string() }),
    }),
  }),
});

/**
 * A mensagem do 23514, ou `null` (outro erro, ou 23514 sem mensagem). Quem chama reconhece o
 * gatilho pelo texto exato do `RAISE EXCEPTION` (o nome em `CONSTRAINT` se perde no adapter).
 */
export function mensagemDaChecagem(erro: unknown): string | null {
  const lido = ErroDeChecagem.safeParse(erro);
  return lido.success ? lido.data.meta.driverAdapterError.cause.originalMessage : null;
}
