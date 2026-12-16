import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { SenhaNovaSchema, TokenDoLinkSchema } from '../../auth/validators/token-de-senha.js';

export interface EntradaConfirmarCadastro {
  token: string;
  senha: string;
}

/** `POST /cadastro/confirmar` (S2.5): o token do link de verificação e a senha da conta. */
export class ConfirmarCadastroValidator extends ValidadorEntrada<EntradaConfirmarCadastro> {
  protected readonly schema = z.object({ token: TokenDoLinkSchema, senha: SenhaNovaSchema }).strict();
}
