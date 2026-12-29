import { z } from 'zod';
import { PaginacaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { SITUACOES_NA_PREVIA, type SituacaoNaPrevia } from '../repositories/linha-da-previa.js';

/** `GET /importacoes/:id`: a página das linhas. */
export interface EntradaVerPrevia {
  readonly situacao?: SituacaoNaPrevia | undefined;
  readonly cursor?: string | undefined;
  readonly limite: number;
}

export class VerPreviaValidator extends ValidadorEntrada<EntradaVerPrevia> {
  protected readonly schema = z
    .object({
      ...PaginacaoSchema.shape,
      situacao: z.enum(SITUACOES_NA_PREVIA).optional().describe('Só as linhas nesta situação'),
    })
    .strict();
}
