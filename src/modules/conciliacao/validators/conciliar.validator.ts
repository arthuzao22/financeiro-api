import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Por lado: cobre folha e repasse de cartão, e o corpo fica abaixo dos 100 KB. */
export const MAXIMO_POR_LADO = 500;

/** `POST /conciliacao` (S7.7a). */
export interface EntradaConciliar {
  readonly contaId: string;
  readonly linhaIds: readonly string[];
  readonly movimentacaoIds: readonly string[];
}

const IdsSchema = z
  .array(UuidSchema)
  .min(1)
  .max(MAXIMO_POR_LADO)
  .refine((ids) => new Set(ids).size === ids.length, 'Há id repetido');

export class ConciliarValidator extends ValidadorEntrada<EntradaConciliar> {
  protected readonly schema = z
    .object({
      contaId: UuidSchema.describe('Conta ativa da empresa, a mesma de todas as linhas e movimentações'),
      linhaIds: IdsSchema.describe('Linhas do extrato já importado, sem repetir'),
      movimentacaoIds: IdsSchema.describe(
        'Movimentações do livro, sem repetir. Parcela não serve: registre a baixa e use baixa.id',
      ),
    })
    .strict();
}
