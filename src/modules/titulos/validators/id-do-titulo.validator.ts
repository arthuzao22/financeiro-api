import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de um título. */
export interface ParametrosDoTitulo {
  readonly id: string;
}

export class IdDoTituloValidator extends ValidadorEntrada<ParametrosDoTitulo> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
