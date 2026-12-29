import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de um modelo de CSV. */
export interface ParametrosDoMapeamentoCsv {
  readonly id: string;
}

export class IdDoMapeamentoCsvValidator extends ValidadorEntrada<ParametrosDoMapeamentoCsv> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
