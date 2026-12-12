import { Decimal } from '@prisma/client/runtime/client';
import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import type { ValorNumeric } from '../numeric.js';
import { Percentual, UNIDADES_POR_CEM_POR_CENTO } from '../percentual.js';
import { esperarErro } from './capturar-erro.js';

describe('Percentual.deTexto (4 casas no ponto percentual: 1% = 10 000 unidades)', () => {
  it.each([
    ['2', 20000n],
    ['2.00', 20000n],
    ['12.5', 125000n],
    ['0.0333', 333n],
    ['0.0001', 1n],
    ['0', 0n],
    ['100', 1000000n],
    ['999.9999', 9999999n],
  ])('RN-06: "%s" → %s unidades', (texto, esperado) => {
    expect(Percentual.deTexto(texto).unidades).toBe(esperado);
  });

  it('100% equivale à escala interna', () => {
    expect(Percentual.deTexto('100').unidades).toBe(UNIDADES_POR_CEM_POR_CENTO);
  });

  it.each(['0.00001', '-1', '+1', '1000', '1,5', '1e2', '', ' 2', '2.', '.5', '01', 'NaN', '12.5%'])(
    'RN-06: recusa "%s" com percentual_invalido',
    (texto) => {
      esperarErro(() => Percentual.deTexto(texto), 'percentual_invalido', texto);
    },
  );

  it('ehValido acompanha deTexto', () => {
    expect(Percentual.ehValido('12.5')).toBe(true);
    expect(Percentual.ehValido('0.00001')).toBe(false);
  });
});

describe('Percentual.deNumeric (Decimal do Prisma por toFixed(4))', () => {
  it.each([
    ['12.5', 125000n],
    ['0.0333', 333n],
    ['100', 1000000n],
  ])('Decimal("%s") → %s unidades', (texto, esperado) => {
    expect(Percentual.deNumeric(new Decimal(texto)).unidades).toBe(esperado);
  });

  it.each(['0.00001', '-1', '1000', 'Infinity', 'NaN'])(
    'Decimal("%s") fora de numeric(7,4) sem sinal é erro do servidor (Error, não ErroValidacao)',
    (texto) => {
      expect(() => Percentual.deNumeric(new Decimal(texto))).toThrow(Error);
      expect(() => Percentual.deNumeric(new Decimal(texto))).not.toThrow(ErroValidacao);
    },
  );
});

describe('Percentual.deNumeric com ValorNumeric falso (fronteira de tipo)', () => {
  const falso = (texto: string, casas: number, finito = true): ValorNumeric => ({
    toFixed: (): string => texto,
    isFinite: (): boolean => finito,
    decimalPlaces: (): number => casas,
  });

  it('valor válido com 4 casas funciona', () => {
    expect(Percentual.deNumeric(falso('12.5000', 4)).unidades).toBe(125000n);
  });

  it.each([
    ['5 casas', falso('0.0000', 5)],
    ['não finito', falso('0.0000', 0, false)],
    ['fora de numeric(7,4)', falso('1000.0000', 4)],
    ['negativo', falso('-1.0000', 4)],
  ])('%s é Error simples (500), não ErroValidacao', (_nome, valor) => {
    expect(() => Percentual.deNumeric(valor)).toThrow(Error);
    expect(() => Percentual.deNumeric(valor)).not.toThrow(ErroValidacao);
  });

  it('number (ponto flutuante) não compila como ValorNumeric', () => {
    // @ts-expect-error number não tem isFinite() nem decimalPlaces() como métodos
    expect(() => Percentual.deNumeric(2.5)).toThrow();
  });
});

describe('Percentual: comparação e saída', () => {
  it('compara pelas unidades e reconhece zero', () => {
    const dois = Percentual.deTexto('2');
    const tres = Percentual.deTexto('3');
    expect(dois.igual(Percentual.deTexto('2.0000'))).toBe(true);
    expect(dois.igual(tres)).toBe(false);
    expect(tres.maiorQue(dois)).toBe(true);
    expect(dois.maiorQue(dois)).toBe(false);
    expect(dois.menorQue(tres)).toBe(true);
    expect(dois.menorQue(dois)).toBe(false);
    expect(Percentual.deTexto('0.0000').ehZero()).toBe(true);
    expect(dois.ehZero()).toBe(false);
  });

  it.each([
    ['12.5', '12.5000'],
    ['0.0333', '0.0333'],
    ['0', '0.0000'],
    ['100', '100.0000'],
    ['999.9999', '999.9999'],
  ])('"%s" sai "%s" (numeric(7,4))', (texto, esperado) => {
    expect(Percentual.deTexto(texto).paraDecimal()).toBe(esperado);
  });

  it('JSON.stringify não quebra com bigint e toString leva o símbolo', () => {
    expect(JSON.stringify({ taxa: Percentual.deTexto('2.5') })).toBe('{"taxa":"2.5000"}');
    expect(String(Percentual.deTexto('2.5'))).toBe('2.5000%');
  });
});
