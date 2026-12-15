import { describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { esperarErro } from '../../valores/__tests__/capturar-erro.js';
import { Vigencia } from '../vigencia.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);

describe('Vigencia (de e até incluídos; até nulo = em aberto)', () => {
  const marco = Vigencia.deTextos('2027-03-01', '2027-03-31');

  it.each([
    ['2027-02-28', false],
    ['2027-03-01', true],
    ['2027-03-15', true],
    ['2027-03-31', true],
    ['2027-04-01', false],
  ])('2027-03-01..2027-03-31 cobre %s? %s', (texto, esperado) => {
    expect(marco.cobre(data(texto))).toBe(esperado);
  });

  it('em aberto cobre do início em diante, nunca antes', () => {
    const aberta = Vigencia.deTextos('2027-03-01', null);
    expect(aberta.emAberto()).toBe(true);
    expect(aberta.cobre(data('2027-02-28'))).toBe(false);
    expect(aberta.cobre(data('2027-03-01'))).toBe(true);
    expect(aberta.cobre(data('9999-12-31'))).toBe(true);
  });

  it('fechada não está em aberto', () => {
    expect(marco.emAberto()).toBe(false);
  });

  it('aceita de = até (um dia) e cobre só ele', () => {
    const dia = Vigencia.criar(data('2027-03-10'), data('2027-03-10'));
    expect(dia.cobre(data('2027-03-10'))).toBe(true);
    expect(dia.cobre(data('2027-03-09'))).toBe(false);
    expect(dia.cobre(data('2027-03-11'))).toBe(false);
  });

  it('recusa até antes de de com vigencia_invalida (como o CHECK do banco)', () => {
    esperarErro(() => Vigencia.deTextos('2027-03-02', '2027-03-01'), 'vigencia_invalida');
  });

  it('data inválida em uma ponta recusa com data_invalida', () => {
    esperarErro(() => Vigencia.deTextos('2027-02-30', null), 'data_invalida');
    esperarErro(() => Vigencia.deTextos('2027-02-01', '2027-02-29'), 'data_invalida');
  });

  it('expõe as pontas e serializa em texto', () => {
    expect(marco.de.paraTexto()).toBe('2027-03-01');
    expect(marco.ate?.paraTexto()).toBe('2027-03-31');
    expect(JSON.stringify(marco)).toBe('{"de":"2027-03-01","ate":"2027-03-31"}');
    expect(Vigencia.deTextos('2027-03-01', null).toJSON()).toEqual({ de: '2027-03-01', ate: null });
  });
});
