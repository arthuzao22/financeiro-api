import { describe, expect, it } from 'vitest';
import { Competencia } from '../competencia.js';
import { DataDeNegocio } from '../data-de-negocio.js';
import { Periodo } from '../periodo.js';
import { esperarErro } from './capturar-erro.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const marco = Periodo.deTextos('2027-03-01', '2027-03-31');

describe('Periodo (intervalo fechado: início e fim entram)', () => {
  it.each([
    ['2027-03-01', true],
    ['2027-03-15', true],
    ['2027-03-31', true],
    ['2027-02-28', false],
    ['2027-04-01', false],
  ])('2027-03-01..2027-03-31 contém %s? %s', (texto, esperado) => {
    expect(marco.contem(data(texto))).toBe(esperado);
  });

  it('aceita o mesmo dia e contém só ele', () => {
    const dia = Periodo.criar(data('2027-03-10'), data('2027-03-10'));
    expect(dia.contem(data('2027-03-10'))).toBe(true);
    expect(dia.contem(data('2027-03-11'))).toBe(false);
  });

  it('recusa início depois do fim com periodo_invalido', () => {
    esperarErro(() => Periodo.deTextos('2027-04-01', '2027-03-31'), 'periodo_invalido');
  });

  it('data inválida em uma ponta recusa com data_invalida', () => {
    esperarErro(() => Periodo.deTextos('2027-02-29', '2027-03-31'), 'data_invalida');
  });

  it.each([
    ['2028-02', '2028-02-01', '2028-02-29'],
    ['2027-02', '2027-02-01', '2027-02-28'],
    ['2027-03', '2027-03-01', '2027-03-31'],
  ])('RN-02: daCompetencia(%s) = %s..%s', (texto, inicio, fim) => {
    const periodo = Periodo.daCompetencia(Competencia.deTexto(texto));
    expect(periodo.toJSON()).toEqual({ inicio, fim });
  });

  it('iguala por início e fim', () => {
    expect(marco.igual(Periodo.daCompetencia(Competencia.deTexto('2027-03')))).toBe(true);
    expect(marco.igual(Periodo.deTextos('2027-03-01', '2027-03-30'))).toBe(false);
    expect(marco.igual(Periodo.deTextos('2027-03-02', '2027-03-31'))).toBe(false);
  });

  it('toString sai "início..fim"', () => {
    expect(String(marco)).toBe('2027-03-01..2027-03-31');
  });

  it('JSON.stringify sai com as duas datas em texto', () => {
    expect(JSON.stringify({ periodo: marco })).toBe('{"periodo":{"inicio":"2027-03-01","fim":"2027-03-31"}}');
  });
});
