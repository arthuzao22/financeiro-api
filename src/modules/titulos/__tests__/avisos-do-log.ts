import { z } from 'zod';

/** O aviso da recusa como sai do pino. `.strict()`: qualquer campo a mais (dado pessoal, erro cru) falha. */
const Aviso = z
  .object({
    level: z.literal(40),
    time: z.number(),
    pid: z.number(),
    hostname: z.string(),
    tituloId: z.string(),
    recusa: z.string(),
    msg: z.literal('gravação do título recusada pelo banco: 409 estado_alterado'),
  })
  .strict();

/** O título e o texto da recusa de cada aviso, na ordem. */
export function avisosDe(logs: readonly string[]): [tituloId: string, recusa: string][] {
  return logs.map((linha) => {
    const { tituloId, recusa } = Aviso.parse(JSON.parse(linha));
    return [tituloId, recusa];
  });
}
