import { z } from 'zod';

/** Agência e conta com dígito: `x` vira `X`. */
const comDigitoMaiusculo = (valor: string): string => valor.toUpperCase();

/**
 * Formatos bancários comuns (pessoas e contas financeiras). Iguais aos CHECKs do banco
 * (`*_agencia_ck`, `*_conta_ck`, `contas_financeiras_banco_codigo_ck`).
 */

/** Código COMPE do banco: 3 dígitos. */
export const BancoCompeSchema = z.string().regex(/^\d{3}$/, 'Código COMPE de 3 dígitos');

/** Agência: até 5 dígitos e o dígito opcional (`X` em maiúscula). */
export const AgenciaSchema = z
  .string()
  .regex(/^\d{1,5}(-[0-9Xx])?$/, 'Até 5 dígitos e o dígito opcional, ex.: "1234-5"')
  .transform(comDigitoMaiusculo);

/** Número da conta: até 20 dígitos e o dígito opcional (1 ou 2, `X` em maiúscula). */
export const NumeroDaContaSchema = z
  .string()
  .regex(/^\d{1,20}(-[0-9Xx]{1,2})?$/, 'Até 20 dígitos e o dígito opcional, ex.: "12345-6"')
  .transform(comDigitoMaiusculo);
