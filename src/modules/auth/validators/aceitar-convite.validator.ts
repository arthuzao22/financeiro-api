import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { SenhaNovaSchema, TokenDoLinkSchema } from './token-de-senha.js';

/** Conta nova (sem senha): o token do convite e a senha que a pessoa escolhe. */
export interface EntradaAceitarConvite {
  token: string;
  senha: string;
}

export class AceitarConviteValidator extends ValidadorEntrada<EntradaAceitarConvite> {
  protected readonly schema = z.object({ token: TokenDoLinkSchema, senha: SenhaNovaSchema }).strict();
}
