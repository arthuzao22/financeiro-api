import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CodigoTotpSchema } from './codigo-do-segundo-fator.validator.js';

/** `xxxxx-xxxxx`, aceitando maiúsculas, espaço ou sem hífen; o formato fino fica no domínio. */
const TAMANHO_MAXIMO_RECUPERACAO = 20;

export type EntradaVerificarSegundoFator = { codigo: string } | { codigoRecuperacao: string };

const MENSAGEM_UM_DOS_DOIS = 'Informe codigo ou codigoRecuperacao (só um)';

/**
 * Verificar a sessão: o TOTP OU um código de recuperação (exatamente um). Objeto único e estrito
 * (o contrato mostra `additionalProperties: false`); a saída é a união discriminada pelo campo.
 */
export class VerificarSegundoFatorValidator extends ValidadorEntrada<EntradaVerificarSegundoFator> {
  protected readonly schema = z
    .object({
      codigo: CodigoTotpSchema.optional(),
      codigoRecuperacao: z
        .string()
        .min(1)
        .max(TAMANHO_MAXIMO_RECUPERACAO)
        .optional()
        .describe('Um dos 10 códigos de recuperação (uso único), ex.: abcde-fghjk'),
    })
    .strict()
    .transform((corpo, contexto): EntradaVerificarSegundoFator => {
      const { codigo, codigoRecuperacao } = corpo;
      if (codigo !== undefined && codigoRecuperacao === undefined) return { codigo };
      if (codigoRecuperacao !== undefined && codigo === undefined) return { codigoRecuperacao };
      contexto.issues.push({ code: 'custom', message: MENSAGEM_UM_DOS_DOIS, input: corpo, path: [] });
      return z.NEVER;
    });
}
