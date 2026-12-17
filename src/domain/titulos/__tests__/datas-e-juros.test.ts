import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { centavos, data, pct } from './apoio.js';

describe('DataDeNegocio: aritmética usada pelos títulos (D50)', () => {
  it.each([
    ['2027-01-31', 1, '2027-02-28'],
    ['2028-01-31', 1, '2028-02-29'],
    ['2027-01-31', 3, '2027-04-30'],
    ['2027-11-30', 2, '2028-01-30'],
    ['2027-03-31', -1, '2027-02-28'],
    ['2027-01-15', -1, '2026-12-15'],
  ])('somarMeses %s %+d → %s', (texto, meses, esperado) => {
    expect(data(texto).somarMeses(meses).paraTexto()).toBe(esperado);
  });

  it('diasAte conta dias corridos (2027-03-10 → 2027-04-24 = 45)', () => {
    expect(data('2027-03-10').diasAte(data('2027-04-24'))).toBe(45);
    expect(data('2027-04-24').diasAte(data('2027-03-10'))).toBe(-45);
    expect(data('2000-07-03').diasAte(data('2025-02-22'))).toBe(9000);
  });

  it('somarDias sem laço dia a dia atravessa milhares de dias', () => {
    expect(data('2000-07-03').somarDias(8999).paraTexto()).toBe('2025-02-21');
    expect(data('9999-12-31').somarDias(-3_652_058).paraTexto()).toBe('0001-01-01');
  });

  it.each([3_652_059, -3_652_059, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER])(
    'salto de %i dias passa do limite da faixa → data_invalida antes da conta',
    (dias) => {
      expect(() => data('2027-01-01').somarDias(dias)).toThrow(ErroValidacao);
    },
  );

  it.each([
    ['2027-03-10', 'quarta'],
    ['2027-05-15', 'sabado'],
    ['2027-05-16', 'domingo'],
    ['2027-05-17', 'segunda'],
    ['2026-12-16', 'quarta'],
  ])('diaDaSemana %s → %s', (texto, esperado) => {
    expect(data(texto).diaDaSemana()).toBe(esperado);
  });
});

describe('Dinheiro.aplicarProRata: uma rodada meio-para-par (D50 c)', () => {
  it.each([
    [33333, 1, 11],
    [4500, 1, 2],
    [7500, 1, 2],
    [100000, 1, 33],
    [100000, 45, 1500],
    [100000, 3, 100],
  ])('%i centavos, 1%% a.m., %i dias → %i', (base, dias, esperado) => {
    expect(centavos(base).aplicarProRata(pct('1'), dias, 30).centavos).toBe(BigInt(esperado));
  });

  it('dias negativos ou período zero são erro de programação', () => {
    expect(() => centavos(100).aplicarProRata(pct('1'), -1, 30)).toThrow(Error);
    expect(() => centavos(100).aplicarProRata(pct('1'), 1, 0)).toThrow(Error);
  });
});
