import { describe, expect, it } from 'vitest';
import { absoluto, dividirMeioParaPar } from '../aritmetica.js';
import { diasNoMes, ehBissexto, ehMesValido } from '../calendario.js';

describe('dividirMeioParaPar (half-even simétrico, em bigint)', () => {
  it.each([
    ['5 / 2 = 2,5 → 2', 5n, 2n, 2n],
    ['7 / 2 = 3,5 → 4', 7n, 2n, 4n],
    ['-5 / 2 = -2,5 → -2', -5n, 2n, -2n],
    ['-7 / 2 = -3,5 → -4', -7n, 2n, -4n],
    ['6 / 4 = 1,5 → 2', 6n, 4n, 2n],
    ['10 / 4 = 2,5 → 2', 10n, 4n, 2n],
    ['11 / 4 = 2,75 → 3', 11n, 4n, 3n],
    ['9 / 4 = 2,25 → 2', 9n, 4n, 2n],
    ['1 / 3 = 0,33 → 0', 1n, 3n, 0n],
    ['2 / 3 = 0,67 → 1', 2n, 3n, 1n],
    ['0 / 7 = 0', 0n, 7n, 0n],
    ['8 / 4 = 2 (exato)', 8n, 4n, 2n],
  ])('RN-06: %s', (...[, numerador, divisor, esperado]) => {
    expect(dividirMeioParaPar(numerador, divisor)).toBe(esperado);
  });

  it.each([0n, -1n])('divisor %s recusa (erro de programação)', (divisor) => {
    expect(() => dividirMeioParaPar(10n, divisor)).toThrow(Error);
  });

  it('absoluto de bigint', () => {
    expect(absoluto(-5n)).toBe(5n);
    expect(absoluto(5n)).toBe(5n);
    expect(absoluto(0n)).toBe(0n);
  });
});

describe('calendário gregoriano', () => {
  it.each([
    [2000, true],
    [2024, true],
    [2028, true],
    [1900, false],
    [2100, false],
    [2027, false],
  ])('%s é bissexto? %s', (ano, esperado) => {
    expect(ehBissexto(ano)).toBe(esperado);
  });

  it.each([
    [2027, 1, 31],
    [2027, 2, 28],
    [2028, 2, 29],
    [2027, 4, 30],
    [2027, 6, 30],
    [2027, 9, 30],
    [2027, 11, 30],
    [2027, 12, 31],
    [2027, 0, 0],
    [2027, 13, 0],
    [2027, 1.5, 0],
  ])('%s-%s tem %s dias', (ano, mes, esperado) => {
    expect(diasNoMes(ano, mes)).toBe(esperado);
  });

  it('mês válido é inteiro de 1 a 12', () => {
    expect(ehMesValido(1)).toBe(true);
    expect(ehMesValido(12)).toBe(true);
    expect(ehMesValido(0)).toBe(false);
    expect(ehMesValido(13)).toBe(false);
    expect(ehMesValido(Number.NaN)).toBe(false);
  });
});
