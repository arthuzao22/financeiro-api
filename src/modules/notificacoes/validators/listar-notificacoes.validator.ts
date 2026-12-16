import { z } from 'zod';
import { PaginacaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

const ListarNotificacoesSchema = PaginacaoSchema.extend({
  somenteNaoLidas: z
    .enum(['true', 'false'])
    .default('false')
    .transform((valor) => valor === 'true')
    .describe('true: só as não lidas'),
}).strict();

/** `GET /notificacoes?somenteNaoLidas=&cursor=&limite=`. */
export type EntradaListarNotificacoes = z.output<typeof ListarNotificacoesSchema>;

export class ListarNotificacoesValidator extends ValidadorEntrada<EntradaListarNotificacoes> {
  protected readonly schema = ListarNotificacoesSchema;
}
