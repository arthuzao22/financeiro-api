import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

const MarcarTodasSchema = z
  .object({
    ate: z.iso
      .datetime({ offset: true })
      .optional()
      .describe(
        'Só as criadas até este instante (o painel manda o criadaEm da mais recente que mostrou); ' +
          'sem ele, todas as não lidas',
      ),
  })
  .strict();

/** `POST /notificacoes/lidas` com `{ ate? }`. */
export type EntradaMarcarTodas = z.output<typeof MarcarTodasSchema>;

export class MarcarTodasValidator extends ValidadorEntrada<EntradaMarcarTodas> {
  protected readonly schema = MarcarTodasSchema;
}
