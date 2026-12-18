import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de uma parcela. */
export interface ParametrosDaParcela {
  readonly id: string;
}

export class IdDaParcelaValidator extends ValidadorEntrada<ParametrosDaParcela> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
