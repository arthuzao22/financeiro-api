import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:linhaId` das rotas de uma linha do extrato. */
export interface ParametrosDaLinha {
  readonly linhaId: string;
}

export class IdDaLinhaValidator extends ValidadorEntrada<ParametrosDaLinha> {
  protected readonly schema = z.object({ linhaId: UuidSchema }).strict();
}
