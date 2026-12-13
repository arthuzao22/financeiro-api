import { z } from 'zod';
import { EmailSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Teto só contra corpo abusivo (Argon2 de texto enorme); a política de senha é da S1.4. */
const TAMANHO_MAXIMO_SENHA = 200;
const TAMANHO_MAXIMO_EMAIL = 254;

export interface EntradaLogin {
  email: string;
  senha: string;
}

export class LoginValidator extends ValidadorEntrada<EntradaLogin> {
  protected readonly schema = z
    .object({
      email: z.string().max(TAMANHO_MAXIMO_EMAIL).pipe(EmailSchema),
      senha: z.string().min(1).max(TAMANHO_MAXIMO_SENHA),
    })
    .strict();
}
