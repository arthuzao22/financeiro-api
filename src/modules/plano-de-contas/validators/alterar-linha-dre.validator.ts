import { z } from 'zod';
import {
  SINAIS_DE_LINHA_DRE,
  type SinalDeLinhaDre,
} from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { algumCampoAlemDaVersao, CodigoSchema, NomeDoPlanoSchema } from './campos-do-plano.js';

/**
 * `PATCH /dre/estrutura/:id`: ausente mantém. O tipo não muda; a ordem muda só por `reordenar`; a
 * situação por `ativar` e `desativar`.
 */
export interface EntradaAlterarLinhaDre {
  readonly versao: number;
  readonly codigo?: string | undefined;
  readonly nome?: string | undefined;
  readonly sinal?: SinalDeLinhaDre | null | undefined;
}

export class AlterarLinhaDreValidator extends ValidadorEntrada<EntradaAlterarLinhaDre> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema,
      codigo: CodigoSchema.optional(),
      nome: NomeDoPlanoSchema.optional(),
      sinal: z
        .enum(SINAIS_DE_LINHA_DRE)
        .nullable()
        .optional()
        .describe('Coerente com o tipo gravado: obrigatório na soma, null na subtotal'),
    })
    .strict()
    .superRefine(algumCampoAlemDaVersao)
    .meta({ minProperties: 2 });
}
