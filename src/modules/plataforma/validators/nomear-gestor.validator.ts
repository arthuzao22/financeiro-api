import { z } from 'zod';
import { EmailDeEntradaSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /plataforma/grupos/:id/gestores`: um usuário que já existe e está ativo, pelo e-mail. */
export interface EntradaNomearGestor {
  readonly email: string;
}

export class NomearGestorValidator extends ValidadorEntrada<EntradaNomearGestor> {
  protected readonly schema = z
    .object({ email: EmailDeEntradaSchema.describe('E-mail de uma conta existente e ativa') })
    .strict();
}
