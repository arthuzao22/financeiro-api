import { describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../data-de-negocio.js';
import { esperarErro } from './capturar-erro.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);

describe('DataDeNegocio.fimDoMes', () => {
  it.each([
    ['2026-12-15', '2026-12-31'],
    ['2026-12-31', '2026-12-31'],
    ['2027-02-01', '2027-02-28'],
    ['2028-02-10', '2028-02-29'],
    ['2100-02-10', '2100-02-28'],
    ['2000-02-10', '2000-02-29'],
    ['2027-04-30', '2027-04-30'],
    ['2027-11-01', '2027-11-30'],
  ])('%s → %s', (texto, esperado) => {
    expect(data(texto).fimDoMes().paraTexto()).toBe(esperado);
  });
});

describe('DataDeNegocio.somarDias (calendário em inteiros, sem Date)', () => {
  it.each([
    ['2026-12-15', 0, '2026-12-15'],
    ['2026-12-31', 1, '2027-01-01'],
    ['2027-01-01', -1, '2026-12-31'],
    ['2027-03-01', -1, '2027-02-28'],
    ['2028-03-01', -1, '2028-02-29'],
    ['2028-02-28', 1, '2028-02-29'],
    ['2027-02-28', 1, '2027-03-01'],
    ['2027-01-31', 1, '2027-02-01'],
    ['2027-05-01', -1, '2027-04-30'],
    ['2026-12-15', 365, '2027-12-15'],
    ['2028-01-01', 366, '2029-01-01'],
    ['0001-01-02', -1, '0001-01-01'],
  ])('%s %+d → %s', (texto, dias, esperado) => {
    expect(data(texto).somarDias(dias).paraTexto()).toBe(esperado);
  });

  it('sair da faixa ou dias fracionados → data_invalida', () => {
    esperarErro(() => data('9999-12-31').somarDias(1), 'data_invalida');
    esperarErro(() => data('0001-01-01').somarDias(-1), 'data_invalida');
    esperarErro(() => data('2027-01-01').somarDias(1.5), 'data_invalida');
  });

  it('é imutável: a original não muda', () => {
    const original = data('2026-12-31');
    original.somarDias(1);
    expect(original.paraTexto()).toBe('2026-12-31');
  });
});
