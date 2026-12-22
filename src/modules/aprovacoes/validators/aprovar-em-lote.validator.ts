import { z } from 'zod';
import { UuidSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

export const MAXIMO_DE_ITENS_DO_LOTE = 50;

export interface ItemDoLote {
  /** Da solicitação, em minúsculas. */
  readonly id: string;
  readonly versao: number;
}

/** `POST /aprovacoes/lote` (S5.5d). */
export interface EntradaAprovarEmLote {
  readonly itens: readonly ItemDoLote[];
}

const semRepeticao = (itens: readonly ItemDoLote[]): boolean =>
  new Set(itens.map((item) => item.id)).size === itens.length;

export class AprovarEmLoteValidator extends ValidadorEntrada<EntradaAprovarEmLote> {
  protected readonly schema = z
    .object({
      itens: z
        .array(
          z
            .object({
              id: UuidSchema.describe('Da solicitação, não do título'),
              versao: VersaoSchema.describe('A versão lida da solicitação'),
            })
            .strict(),
        )
        .min(1)
        .max(MAXIMO_DE_ITENS_DO_LOTE)
        .refine(semRepeticao, 'Id repetido no lote')
        .describe('De 1 a 50, sem id repetido'),
    })
    .strict();
}
