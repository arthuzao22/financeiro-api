import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de uma conta financeira. */
export interface ParametrosDaConta {
  readonly id: string;
}

export class IdDaContaValidator extends ValidadorEntrada<ParametrosDaConta> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
