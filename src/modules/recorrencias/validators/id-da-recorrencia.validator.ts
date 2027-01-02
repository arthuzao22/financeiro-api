import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de uma recorrência. */
export interface ParametrosDaRecorrencia {
  readonly id: string;
}

export class IdDaRecorrenciaValidator extends ValidadorEntrada<ParametrosDaRecorrencia> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
