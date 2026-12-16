import { z } from 'zod';
import { UuidSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /categorias/:id/mover`: o novo pai (null = raiz). */
export interface EntradaMoverCategoria {
  readonly versao: number;
  readonly paiId: string | null;
}

export class MoverCategoriaValidator extends ValidadorEntrada<EntradaMoverCategoria> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema,
      paiId: UuidSchema.nullable().describe('Novo pai (sintético, mesma natureza); null leva para a raiz'),
    })
    .strict();
}
