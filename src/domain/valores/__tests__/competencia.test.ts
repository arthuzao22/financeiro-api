import { describe, expect, it } from 'vitest';
import { ANO_MINIMO_COMPETENCIA, Competencia } from '../competencia.js';
import { DataDeNegocio } from '../data-de-negocio.js';
import { esperarErro } from './capturar-erro.js';

const competencia = (texto: string): Competencia => Competencia.deTexto(texto);

describe('Competencia.deTexto ("AAAA-MM")', () => {
  it('RN-02: aceita "2027-03"', () => {
    const valor = competencia('2027-03');
    expect(valor.ano).toBe(2027);
    expect(valor.mes).toBe(3);
    expect(valor.paraTexto()).toBe('2027-03');
    expect(Competencia.ehValida('2027-03')).toBe(true);
  });

  it.each(['2027-13', '2027-00', '2027-3', '27-03', '2027/03', '2027-03-01', '', ' 2027-03', '1999-12'])(
    'RN-02: recusa "%s" com competencia_invalida',
    (texto) => {
      expect(Competencia.ehValida(texto)).toBe(false);
      esperarErro(() => competencia(texto), 'competencia_invalida', texto);
    },
  );

  it('ano mínimo é 2000 (proposta, a confirmar com a P-14)', () => {
    expect(ANO_MINIMO_COMPETENCIA).toBe(2000);
    expect(competencia('2000-01').paraTexto()).toBe('2000-01');
  });

  it.each([
    [2027, 13],
    [2027, 0],
    [2027.5, 1],
    [1999, 12],
  ])('deCampos(%s, %s) recusa com competencia_invalida', (ano, mes) => {
    esperarErro(() => Competencia.deCampos(ano, mes), 'competencia_invalida');
  });
});

describe('Competencia: navegação e ordem', () => {
  it('RN-02: deData("2027-03-31") → 2027-03', () => {
    expect(Competencia.deData(DataDeNegocio.deTexto('2027-03-31')).paraTexto()).toBe('2027-03');
  });

  it.each([
    ['2026-12', '2027-01'],
    ['2027-03', '2027-04'],
  ])('próxima de %s é %s', (atual, esperada) => {
    expect(competencia(atual).proxima().paraTexto()).toBe(esperada);
  });

  it.each([
    ['2027-01', '2026-12'],
    ['2027-04', '2027-03'],
  ])('anterior de %s é %s', (atual, esperada) => {
    expect(competencia(atual).anterior().paraTexto()).toBe(esperada);
  });

  it('2026-12 < 2027-01 (ordem cronológica)', () => {
    const dezembro = competencia('2026-12');
    const janeiro = competencia('2027-01');
    expect(dezembro.menorQue(janeiro)).toBe(true);
    expect(janeiro.maiorQue(dezembro)).toBe(true);
    expect(dezembro.maiorQue(janeiro)).toBe(false);
    expect(janeiro.menorQue(dezembro)).toBe(false);
    expect(dezembro.igual(competencia('2026-12'))).toBe(true);
    expect(dezembro.igual(janeiro)).toBe(false);
  });

  it.each([
    ['2027-02', '2027-02-01', '2027-02-28'],
    ['2028-02', '2028-02-01', '2028-02-29'],
    ['2100-02', '2100-02-01', '2100-02-28'],
    ['2000-02', '2000-02-01', '2000-02-29'],
    ['2027-04', '2027-04-01', '2027-04-30'],
    ['2027-12', '2027-12-01', '2027-12-31'],
  ])('RN-02: %s vai de %s a %s', (texto, primeiro, ultimo) => {
    expect(competencia(texto).primeiroDia().paraTexto()).toBe(primeiro);
    expect(competencia(texto).ultimoDia().paraTexto()).toBe(ultimo);
  });

  it('JSON.stringify e toString saem "AAAA-MM"', () => {
    expect(JSON.stringify({ competencia: competencia('2027-03') })).toBe('{"competencia":"2027-03"}');
    expect(String(competencia('2027-03'))).toBe('2027-03');
  });
});
