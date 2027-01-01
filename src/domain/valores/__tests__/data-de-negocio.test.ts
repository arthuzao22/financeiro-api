import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { DataDeNegocio, FUSO_PADRAO } from '../data-de-negocio.js';
import { esperarErro } from './capturar-erro.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);

describe('DataDeNegocio.hoje (o dia vira à meia-noite do fuso, sem corte operacional)', () => {
  it('o fuso padrão é America/Sao_Paulo', () => {
    expect(FUSO_PADRAO).toBe('America/Sao_Paulo');
  });

  it.each([
    ['23:30 de 10/12 em SP ainda é 10/12', '2026-12-11T02:30:00Z', 'America/Sao_Paulo', '2026-12-10'],
    ['00:00 de 11/12 em SP já é 11/12', '2026-12-11T03:00:00Z', 'America/Sao_Paulo', '2026-12-11'],
    ['23:59:59 de 31/12 em SP ainda é 31/12', '2027-01-01T02:59:59Z', 'America/Sao_Paulo', '2026-12-31'],
    ['23:30 de 10/12 em Manaus ainda é 10/12', '2026-12-11T03:30:00Z', 'America/Manaus', '2026-12-10'],
    [
      '04:59 em SP já é o dia novo (sem virada às 05:00 do ZGo)',
      '2026-12-11T07:59:00Z',
      'America/Sao_Paulo',
      '2026-12-11',
    ],
    ['UTC usa o próprio dia', '2026-12-11T02:30:00Z', 'UTC', '2026-12-11'],
  ])('%s', (...[, instante, fuso, esperado]) => {
    expect(DataDeNegocio.hoje(new Date(instante), fuso).paraTexto()).toBe(esperado);
  });

  it('repetir o fuso (formatador guardado) dá o mesmo resultado e fuso inválido continua recusado', () => {
    const instante = new Date('2026-12-11T02:30:00Z');
    expect(DataDeNegocio.hoje(instante, 'America/Manaus').paraTexto()).toBe('2026-12-10');
    expect(DataDeNegocio.hoje(instante, 'America/Manaus').paraTexto()).toBe('2026-12-10');
    esperarErro(() => DataDeNegocio.hoje(instante, 'Fuso/Repetido'), 'fuso_invalido');
    esperarErro(() => DataDeNegocio.hoje(instante, 'Fuso/Repetido'), 'fuso_invalido');
  });

  it('sem fuso usa America/Sao_Paulo', () => {
    expect(DataDeNegocio.hoje(new Date('2026-12-11T02:30:00Z')).paraTexto()).toBe('2026-12-10');
  });

  it.each(['Fuso/Inexistente', 'America/SaoPaulo', 'GMT+99'])(
    'fuso "%s" recusa com fuso_invalido',
    (fuso) => {
      esperarErro(() => DataDeNegocio.hoje(new Date('2026-12-11T03:00:00Z'), fuso), 'fuso_invalido');
    },
  );

  it('instante inválido (Date do servidor) é erro de programação, não ErroValidacao', () => {
    expect(() => DataDeNegocio.hoje(new Date('não é data'))).toThrow(Error);
    expect(() => DataDeNegocio.hoje(new Date('não é data'))).not.toThrow(ErroValidacao);
  });
});

describe('DataDeNegocio.deTexto ("AAAA-MM-DD")', () => {
  it.each(['2028-02-29', '2000-02-29', '2027-01-31', '2027-04-30', '2027-12-31'])('aceita "%s"', (texto) => {
    expect(data(texto).paraTexto()).toBe(texto);
    expect(DataDeNegocio.ehValida(texto)).toBe(true);
  });

  it.each([
    '2027-02-29',
    '2100-02-29',
    '2027-04-31',
    '2027-2-1',
    '2027-13-01',
    '2027-00-10',
    '2027-01-00',
    '2027-01-32',
    '27-01-01',
    '2027/01/01',
    '2027-01-01T00:00:00Z',
    '',
  ])('recusa "%s" com data_invalida', (texto) => {
    expect(DataDeNegocio.ehValida(texto)).toBe(false);
    esperarErro(() => data(texto), 'data_invalida', texto);
  });

  it('expõe ano, mês e dia', () => {
    const valor = data('2027-03-09');
    expect([valor.ano, valor.mes, valor.dia]).toEqual([2027, 3, 9]);
  });
});

describe('DataDeNegocio: ordem e saída', () => {
  it('compara em ordem cronológica, inclusive na virada de ano', () => {
    const fimDoAno = data('2026-12-31');
    const inicioDoAno = data('2027-01-01');
    expect(fimDoAno.menorQue(inicioDoAno)).toBe(true);
    expect(inicioDoAno.maiorQue(fimDoAno)).toBe(true);
    expect(fimDoAno.maiorQue(inicioDoAno)).toBe(false);
    expect(inicioDoAno.menorQue(fimDoAno)).toBe(false);
    expect(fimDoAno.igual(data('2026-12-31'))).toBe(true);
    expect(fimDoAno.igual(inicioDoAno)).toBe(false);
  });

  it('JSON.stringify e toString saem "AAAA-MM-DD"', () => {
    expect(JSON.stringify({ vencimento: data('2027-03-09') })).toBe('{"vencimento":"2027-03-09"}');
    expect(String(data('2027-03-09'))).toBe('2027-03-09');
  });
});

describe('DataDeNegocio.noDia', () => {
  it.each([
    ['2027-02-10', 31, '2027-02-28'],
    ['2028-02-10', 30, '2028-02-29'],
    ['2027-04-30', 31, '2027-04-30'],
    ['2027-03-31', 1, '2027-03-01'],
  ])('%s no dia %i → %s', (texto, dia, esperada) => {
    expect(DataDeNegocio.deTexto(texto).noDia(dia).paraTexto()).toBe(esperada);
  });

  it.each([0, -1, 32, 1.5])('dia %d → data_invalida', (dia) => {
    expect(() => DataDeNegocio.deTexto('2027-03-10').noDia(dia)).toThrow(
      expect.objectContaining({ codigo: 'data_invalida' }),
    );
  });
});
