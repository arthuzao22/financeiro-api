import { z } from 'zod';
import { EmailDeEntradaSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

export interface EntradaEsqueciSenha {
  email: string;
}

export class EsqueciSenhaValidator extends ValidadorEntrada<EntradaEsqueciSenha> {
  protected readonly schema = z.object({ email: EmailDeEntradaSchema }).strict();
}
