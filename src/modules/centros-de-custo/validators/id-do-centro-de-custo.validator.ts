import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de um centro de custo. */
export interface ParametrosDoCentroDeCusto {
  readonly id: string;
}

export class IdDoCentroDeCustoValidator extends ValidadorEntrada<ParametrosDoCentroDeCusto> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
