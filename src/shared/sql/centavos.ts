import { z } from 'zod';
import { Dinheiro } from '../../domain/valores/dinheiro.js';

/** Centavos inteiros em texto (`numeric(38,0)`): soma de qualquer tamanho sem passar por `number`. */
export const CentavosSchema = z
  .string()
  .regex(/^\d+$/)
  .transform((texto) => Dinheiro.deCentavos(BigInt(texto)));

/** Como `CentavosSchema`, aceitando `-` (saldo). */
export const CentavosComSinalSchema = z
  .string()
  .regex(/^-?\d+$/)
  .transform((texto) => Dinheiro.deCentavos(BigInt(texto)));
