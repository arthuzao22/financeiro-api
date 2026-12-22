import type { z } from 'zod';
import { ErroPermanenteDoEvento } from './erro-permanente-do-evento.js';
import type { EventoDoOutbox } from './evento-do-outbox.js';

/**
 * O payload no formato do destino. Inválido, é erro permanente: o evento gravado não muda. O erro do Zod
 * não segue adiante (nem como causa), porque pode citar o conteúdo.
 */
export function lerPayload<T>(esquema: z.ZodType<T>, evento: EventoDoOutbox): T {
  const lido = esquema.safeParse(evento.payload);
  if (lido.success) return lido.data;
  throw new ErroPermanenteDoEvento('PayloadInvalido', `payload inválido no evento ${evento.tipo}`);
}
