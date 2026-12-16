import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de uma pessoa. */
export interface ParametrosDaPessoa {
  readonly id: string;
}

export class IdDaPessoaValidator extends ValidadorEntrada<ParametrosDaPessoa> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
