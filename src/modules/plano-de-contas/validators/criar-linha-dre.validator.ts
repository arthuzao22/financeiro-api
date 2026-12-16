import { z } from 'zod';
import {
  SINAIS_DE_LINHA_DRE,
  TIPOS_DE_LINHA_DRE,
  type SinalDeLinhaDre,
  type TipoDeLinhaDre,
} from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CodigoSchema, NomeDoPlanoSchema, OrdemSchema, sinalCoerente } from './campos-do-plano.js';

/** `POST /dre/estrutura`: nasce ativa. */
export interface EntradaCriarLinhaDre {
  readonly codigo: string;
  readonly nome: string;
  readonly ordem: number;
  readonly tipo: TipoDeLinhaDre;
  readonly sinal: SinalDeLinhaDre | null;
}

export class CriarLinhaDreValidator extends ValidadorEntrada<EntradaCriarLinhaDre> {
  protected readonly schema = z
    .object({
      codigo: CodigoSchema.describe('Único na empresa, entre ativas e inativas'),
      nome: NomeDoPlanoSchema,
      ordem: OrdemSchema,
      tipo: z
        .enum(TIPOS_DE_LINHA_DRE)
        .describe('soma recebe categorias; subtotal é calculada. Não muda depois'),
      sinal: z.enum(SINAIS_DE_LINHA_DRE).nullable().describe('Obrigatório na linha soma; null na subtotal'),
    })
    .strict()
    .superRefine(sinalCoerente);
}
