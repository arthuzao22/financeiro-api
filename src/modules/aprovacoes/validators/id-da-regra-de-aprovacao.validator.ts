import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de uma regra de aprovação. */
export interface ParametrosDaRegra {
  readonly id: string;
}

export class IdDaRegraDeAprovacaoValidator extends ValidadorEntrada<ParametrosDaRegra> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
