import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Código de 6 dígitos do app autenticador (TOTP). */
export const CodigoTotpSchema = z
  .string()
  .regex(/^\d{6}$/, 'Esperado: 6 dígitos')
  .describe('Código de 6 dígitos do app autenticador');

export interface EntradaCodigoDoSegundoFator {
  codigo: string;
}

/** Confirmar o cadastro e regenerar os códigos de recuperação: só o TOTP. */
export class CodigoDoSegundoFatorValidator extends ValidadorEntrada<EntradaCodigoDoSegundoFator> {
  protected readonly schema = z.object({ codigo: CodigoTotpSchema }).strict();
}
