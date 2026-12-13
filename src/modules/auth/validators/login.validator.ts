import { z } from 'zod';
import { TAMANHO_MAXIMO_SENHA } from '../../../domain/autenticacao/politica-de-senha.js';
import { EmailDeEntradaSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

// Senha: o teto da `PoliticaDeSenha` (contra Argon2 de texto enorme); o login não aplica o resto.

export interface EntradaLogin {
  email: string;
  senha: string;
}

export class LoginValidator extends ValidadorEntrada<EntradaLogin> {
  protected readonly schema = z
    .object({
      email: EmailDeEntradaSchema,
      senha: z.string().min(1).max(TAMANHO_MAXIMO_SENHA),
    })
    .strict();
}
