import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de uma conciliação. */
export interface ParametrosDaConciliacao {
  readonly id: string;
}

export class IdDaConciliacaoValidator extends ValidadorEntrada<ParametrosDaConciliacao> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
