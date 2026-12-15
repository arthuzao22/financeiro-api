import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de um plano. */
export interface ParametrosDoPlano {
  readonly id: string;
}

export class IdDoPlanoValidator extends ValidadorEntrada<ParametrosDoPlano> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
