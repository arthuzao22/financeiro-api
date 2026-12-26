import { expect, it } from 'vitest';
import { CentavosComSinalSchema, CentavosSchema } from '../centavos.js';

it('lê somas maiores que o inteiro seguro sem perder centavo', () => {
  expect(CentavosSchema.parse('99999999999999999999').centavos).toBe(99_999_999_999_999_999_999n);
  expect(CentavosComSinalSchema.parse('-99999999999999999999').centavos).toBe(-99_999_999_999_999_999_999n);
  expect(CentavosComSinalSchema.parse('0').ehZero()).toBe(true);
});

it('recusa sinal onde não se espera, casas decimais e vazio', () => {
  for (const texto of ['-1', '1.00', '']) expect(CentavosSchema.safeParse(texto).success).toBe(false);
  for (const texto of ['--1', '-1.00', '-', '']) {
    expect(CentavosComSinalSchema.safeParse(texto).success).toBe(false);
  }
});
