import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` de `/titulos/:id/aprovacoes`: o do título. */
export interface ParametrosDoTituloEmAprovacao {
  readonly id: string;
}

export class IdDoTituloEmAprovacaoValidator extends ValidadorEntrada<ParametrosDoTituloEmAprovacao> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
