import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `DELETE /plataforma/grupos/:id/gestores/:usuarioId`. */
export interface ParametrosDoGestor {
  readonly id: string;
  readonly usuarioId: string;
}

export class GestorDoGrupoValidator extends ValidadorEntrada<ParametrosDoGestor> {
  protected readonly schema = z.object({ id: UuidSchema, usuarioId: UuidSchema }).strict();
}
