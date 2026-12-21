import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` (o título) e `:anexoId` de `DELETE /titulos/:id/anexos/:anexoId`. */
export interface ParametrosDoAnexo {
  readonly id: string;
  readonly anexoId: string;
}

export class IdDoAnexoValidator extends ValidadorEntrada<ParametrosDoAnexo> {
  protected readonly schema = z.object({ id: UuidSchema, anexoId: UuidSchema }).strict();
}
