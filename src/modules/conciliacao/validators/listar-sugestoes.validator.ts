import { z } from 'zod';
import { PaginacaoSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `GET /conciliacao/sugestoes`. */
export interface EntradaListarSugestoes {
  readonly contaId: string;
  readonly cursor?: string | undefined;
  readonly limite: number;
}

export class ListarSugestoesValidator extends ValidadorEntrada<EntradaListarSugestoes> {
  protected readonly schema = z
    .object({
      ...PaginacaoSchema.shape,
      contaId: UuidSchema.describe('A conta do extrato; inexistente ou de outra empresa: 404'),
    })
    .strict();
}
