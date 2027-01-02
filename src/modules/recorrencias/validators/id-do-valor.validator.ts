import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` (a recorrência) e `:valorId` de `PATCH /recorrencias/:id/valores/:valorId`. */
export interface ParametrosDoValor {
  readonly id: string;
  readonly valorId: string;
}

export class IdDoValorValidator extends ValidadorEntrada<ParametrosDoValor> {
  protected readonly schema = z.object({ id: UuidSchema, valorId: UuidSchema }).strict();
}
