import { z } from 'zod';
import type { ParSugerido } from '../../../domain/conciliacao/pares-da-sugestao.js';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

export const MAXIMO_DE_PARES_DO_LOTE = 100;

/** `POST /conciliacao/sugestoes/aceitar` (S7.7c). */
export interface EntradaAceitarSugestoes {
  readonly contaId: string;
  readonly pares: readonly ParSugerido[];
}

const semRepetir =
  (idDe: (par: ParSugerido) => string) =>
  (pares: readonly ParSugerido[]): boolean =>
    new Set(pares.map(idDe)).size === pares.length;

export class AceitarSugestoesValidator extends ValidadorEntrada<EntradaAceitarSugestoes> {
  protected readonly schema = z
    .object({
      contaId: UuidSchema.describe('A conta do extrato; inexistente ou de outra empresa: 404'),
      pares: z
        .array(
          z
            .object({
              linhaId: UuidSchema.describe('linha.id em GET /conciliacao/sugestoes'),
              movimentacaoId: UuidSchema.describe('O id da sugestão de tipo movimentacao e confiança alta'),
            })
            .strict(),
        )
        .min(1)
        .max(MAXIMO_DE_PARES_DO_LOTE)
        .refine(
          semRepetir(({ linhaId }) => linhaId),
          'Há linha repetida',
        )
        .refine(
          semRepetir(({ movimentacaoId }) => movimentacaoId),
          'Há movimentação repetida',
        )
        .describe('De 1 a 100, sem repetir linha nem movimentação'),
    })
    .strict();
}
