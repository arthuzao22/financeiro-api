import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de uma importação. */
export interface ParametrosDaImportacao {
  readonly id: string;
}

export class IdDaImportacaoValidator extends ValidadorEntrada<ParametrosDaImportacao> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
