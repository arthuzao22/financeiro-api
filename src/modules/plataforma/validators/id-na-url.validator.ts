import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de uma empresa ou de um grupo da plataforma. */
export interface ParametroId {
  readonly id: string;
}

export class IdNaUrlValidator extends ValidadorEntrada<ParametroId> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
