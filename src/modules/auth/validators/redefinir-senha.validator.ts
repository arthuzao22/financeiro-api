import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { SenhaNovaSchema, TokenDoLinkSchema } from './token-de-senha.js';

export interface EntradaRedefinirSenha {
  token: string;
  senha: string;
}

export class RedefinirSenhaValidator extends ValidadorEntrada<EntradaRedefinirSenha> {
  protected readonly schema = z.object({ token: TokenDoLinkSchema, senha: SenhaNovaSchema }).strict();
}
