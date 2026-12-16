import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de uma categoria ou de uma linha da DRE. */
export interface ParametrosDoPlano {
  readonly id: string;
}

export class IdNoPlanoValidator extends ValidadorEntrada<ParametrosDoPlano> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
