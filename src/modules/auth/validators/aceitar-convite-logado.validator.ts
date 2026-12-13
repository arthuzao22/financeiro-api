import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { TokenDoLinkSchema } from './token-de-senha.js';

/** Quem já tem senha, com sessão: só o token do convite (a senha não muda). */
export interface EntradaAceitarConviteLogado {
  token: string;
}

export class AceitarConviteLogadoValidator extends ValidadorEntrada<EntradaAceitarConviteLogado> {
  protected readonly schema = z.object({ token: TokenDoLinkSchema }).strict();
}
