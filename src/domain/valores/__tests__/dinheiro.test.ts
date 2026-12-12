import { Decimal } from '@prisma/client/runtime/client';
import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { Dinheiro, MAXIMO_PARTES } from '../dinheiro.js';
import type { ValorNumeric } from '../numeric.js';
import { Percentual } from '../percentual.js';
import { esperarErro } from './capturar-erro.js';

const centavos = (valor: bigint): Dinheiro => Dinheiro.deCentavos(valor);
const partesEmCentavos = (total: bigint, partes: number): bigint[] =>
  centavos(total)
    .distribuir(partes)
    .map((parte) => parte.centavos);
const somar = (valores: readonly bigint[]): bigint => valores.reduce((total, valor) => total + valor, 0n);
const MAXIMO = 999_999_999_999_999n;

describe('Dinheiro.distribuir (RN-06: base truncada, resto inteiro na última parcela)', () => {
  it.each([
    ['R$ 100,00 em 3 parcelas → 33,33 + 33,33 + 33,34', 10000n, 3, [3333n, 3333n, 3334n]],
    ['R$ 2,00 em 3 parcelas → 0,66 + 0,66 + 0,68', 200n, 3, [66n, 66n, 68n]],
    ['R$ 0,01 em 3 parcelas → 0,00 + 0,00 + 0,01', 1n, 3, [0n, 0n, 1n]],
    ['R$ 0,02 em 3 parcelas → 0,00 + 0,00 + 0,02', 2n, 3, [0n, 0n, 2n]],
    ['R$ 10,00 em 3 parcelas → 3,33 + 3,33 + 3,34', 1000n, 3, [333n, 333n, 334n]],
    ['R$ 100,00 em 7 parcelas → 14,28 × 6 + 14,32', 10000n, 7, [...Array<bigint>(6).fill(1428n), 1432n]],
    ['R$ 100,00 em 1 parcela → 100,00', 10000n, 1, [10000n]],
    ['R$ 0,00 em 3 parcelas → 0,00 × 3', 0n, 3, [0n, 0n, 0n]],
  ])('RN-06: %s', (...[, total, partes, esperado]) => {
    expect(partesEmCentavos(total, partes)).toEqual(esperado);
  });

  it.each([
    ['0', 0],
    ['-1', -1],
    ['2.5', 2.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['1001 (acima de MAXIMO_PARTES)', MAXIMO_PARTES + 1],
  ])('RN-06: recusa quantidade de partes %s (erro de programação, não ErroValidacao)', (_nome, partes) => {
    expect(() => centavos(10000n).distribuir(partes)).toThrow(Error);
    expect(() => centavos(10000n).distribuir(partes)).not.toThrow(ErroValidacao);
  });

  it('RN-06: aceita o teto de 1000 partes e a soma fecha', () => {
    const resultado = partesEmCentavos(100000n, MAXIMO_PARTES);
    expect(MAXIMO_PARTES).toBe(1000);
    expect(resultado).toHaveLength(1000);
    expect(somar(resultado)).toBe(100000n);
  });

  it('RN-06: recusa distribuir valor negativo (erro de programação, não ErroValidacao)', () => {
    expect(() => centavos(-10000n).distribuir(3)).toThrow(Error);
    expect(() => centavos(-10000n).distribuir(3)).not.toThrow(ErroValidacao);
  });

  it('RN-06: não altera o valor original', () => {
    const total = centavos(10000n);
    total.distribuir(3);
    expect(total.centavos).toBe(10000n);
  });
});

describe('Dinheiro.distribuir: invariante (soma = total, iguais até a última, última ≥ demais)', () => {
  const TOTAIS = [
    ...Array.from({ length: 101 }, (_, i) => BigInt(i)),
    101n,
    999n,
    1000n,
    9999n,
    10000n,
    10001n,
    33333n,
    123456n,
    9999999n,
    123456789n,
    100000000000n,
    MAXIMO - 1n,
    MAXIMO,
  ];
  const PARTES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 17, 24, 36, 48, 60, 99, 100, 360, 999, 1000];

  it.each(TOTAIS.map((total) => [total.toString(), total] as const))(
    'RN-06: total de %s centavos em 1 a 1000 partes',
    (_nome, total) => {
      for (const partes of PARTES) {
        const resultado = partesEmCentavos(total, partes);
        const base = resultado[0] ?? 0n;
        const ultima = resultado.at(-1) ?? 0n;
        expect(resultado).toHaveLength(partes);
        expect(somar(resultado)).toBe(total);
        expect(new Set(resultado.slice(0, -1)).size).toBeLessThanOrEqual(1);
        expect(ultima >= base).toBe(true);
        expect(ultima - base < BigInt(partes)).toBe(true);
      }
    },
  );
});

describe('Dinheiro.multiplicar(Percentual): half-even, uma única vez, em bigint', () => {
  it.each([
    ['R$ 1.000,00 × 2% = 20,00', 100000n, '2', 2000n],
    ['R$ 12,50 × 1% = 0,12 (0,125 → par abaixo)', 1250n, '1', 12n],
    ['R$ 13,50 × 1% = 0,14 (0,135 → par acima)', 1350n, '1', 14n],
    ['R$ 14,50 × 1% = 0,14 (0,145 → par abaixo)', 1450n, '1', 14n],
    ['R$ 0,01 × 50% = 0,00 (0,005 → par 0)', 1n, '50', 0n],
    ['R$ 0,03 × 50% = 0,02 (0,015 → par 2)', 3n, '50', 2n],
    ['R$ 0,05 × 50% = 0,02 (0,025 → par 2)', 5n, '50', 2n],
    ['R$ 1.000,00 × 0,0333% = 0,33', 100000n, '0.0333', 33n],
    ['R$ 100,00 × 33,3333% = 33,33', 10000n, '33.3333', 3333n],
    ['-R$ 13,50 × 1% = -0,14 (simétrico)', -1350n, '1', -14n],
    ['-R$ 12,50 × 1% = -0,12 (simétrico)', -1250n, '1', -12n],
    ['R$ 100,00 × 0% = 0,00', 10000n, '0', 0n],
    ['R$ 100,00 × 100% = 100,00', 10000n, '100', 10000n],
    ['R$ 100,00 × 150% = 150,00', 10000n, '150', 15000n],
  ])('RN-06: %s', (...[, valor, percentual, esperado]) => {
    expect(centavos(valor).multiplicar(Percentual.deTexto(percentual)).centavos).toBe(esperado);
  });

  it('RN-06: valor máximo × 999,9999% não perde precisão (bigint, sem ponto flutuante)', () => {
    const resultado = centavos(MAXIMO).multiplicar(Percentual.deTexto('999.9999'));
    expect(resultado.centavos).toBe(9999998999999990n);
  });
});

describe('Dinheiro: soma, subtração e comparação', () => {
  it('RN-06: 10,00 + 20,00 = 30,00', () => {
    expect(centavos(1000n).somar(centavos(2000n)).centavos).toBe(3000n);
  });

  it('RN-06: 10,00 − 25,00 = −15,00 (negativo é aceito internamente)', () => {
    const resultado = centavos(1000n).subtrair(centavos(2500n));
    expect(resultado.centavos).toBe(-1500n);
    expect(resultado.ehNegativo()).toBe(true);
  });

  it('RN-06: −500,00 + 500,00 = zero', () => {
    const resultado = centavos(-50000n).somar(centavos(50000n));
    expect(resultado.ehZero()).toBe(true);
    expect(resultado.paraDecimal()).toBe('0.00');
  });

  it('RN-06: 1.000,00 + 20,00 + 3,33 − 5,00 = 1.018,33', () => {
    const resultado = centavos(100000n).somar(centavos(2000n)).somar(centavos(333n)).subtrair(centavos(500n));
    expect(resultado.centavos).toBe(101833n);
    expect(resultado.paraDecimal()).toBe('1018.33');
  });

  it('é imutável: somar e subtrair devolvem outra instância e não mudam os operandos', () => {
    const a = centavos(1000n);
    const b = centavos(2000n);
    const soma = a.somar(b);
    const diferenca = a.subtrair(b);
    expect(soma).not.toBe(a);
    expect(diferenca).not.toBe(a);
    expect(a.centavos).toBe(1000n);
    expect(b.centavos).toBe(2000n);
  });

  it('zero() é zero e não negativo', () => {
    expect(Dinheiro.zero().ehZero()).toBe(true);
    expect(Dinheiro.zero().ehNegativo()).toBe(false);
  });

  it('compara pelos centavos', () => {
    const dez = centavos(1000n);
    const vinte = centavos(2000n);
    expect(dez.igual(centavos(1000n))).toBe(true);
    expect(dez.igual(vinte)).toBe(false);
    expect(vinte.maiorQue(dez)).toBe(true);
    expect(dez.maiorQue(dez)).toBe(false);
    expect(dez.menorQue(vinte)).toBe(true);
    expect(dez.menorQue(dez)).toBe(false);
    expect(dez.maiorOuIgual(dez)).toBe(true);
    expect(dez.maiorOuIgual(vinte)).toBe(false);
    expect(dez.menorOuIgual(dez)).toBe(true);
    expect(vinte.menorOuIgual(dez)).toBe(false);
  });
});

describe('Dinheiro.deTexto (entrada sem sinal, até 2 casas, até 9.999.999.999.999,99)', () => {
  it.each([
    ['1234.56', 123456n],
    ['1234.5', 123450n],
    ['1234', 123400n],
    ['0.01', 1n],
    ['0', 0n],
    ['0.00', 0n],
    ['9999999999999.99', MAXIMO],
  ])('RN-06: "%s" → %s centavos', (texto, esperado) => {
    expect(Dinheiro.deTexto(texto).centavos).toBe(esperado);
  });

  it.each([
    '10000000000000.00',
    '1234.567',
    '1234.560',
    '1,234.56',
    '1234,56',
    '1.234,56',
    '1e3',
    'NaN',
    'Infinity',
    '',
    ' 12.00',
    '12.00 ',
    '+12.00',
    '12.',
    '.5',
    '001234.56',
    '-1.00',
    '0.30000000000000004',
    '0x10',
    '１２.００',
  ])('RN-06: recusa "%s" com dinheiro_invalido (sem arredondar)', (texto) => {
    esperarErro(() => Dinheiro.deTexto(texto), 'dinheiro_invalido', texto);
  });

  it('RN-06: recusa ponto flutuante vindo de conta em number (0.1 + 0.2)', () => {
    esperarErro(() => Dinheiro.deTexto(String(0.1 + 0.2)), 'dinheiro_invalido');
  });
});

describe('Dinheiro.deTextoComSinal (saldo inicial)', () => {
  it.each([
    ['-1234.56', -123456n],
    ['1234.56', 123456n],
    ['-0.01', -1n],
    ['-9999999999999.99', -MAXIMO],
  ])('RN-06: "%s" → %s centavos', (texto, esperado) => {
    expect(Dinheiro.deTextoComSinal(texto).centavos).toBe(esperado);
  });

  it('RN-06: "-0.00" vira zero e sai "0.00"', () => {
    const valor = Dinheiro.deTextoComSinal('-0.00');
    expect(valor.ehZero()).toBe(true);
    expect(valor.ehNegativo()).toBe(false);
    expect(valor.paraDecimal()).toBe('0.00');
  });

  it.each(['--1.00', '+1.00', '- 1.00', '−1.00', '-1.234', '-10000000000000.00', '-'])(
    'RN-06: recusa "%s" com dinheiro_invalido',
    (texto) => {
      esperarErro(() => Dinheiro.deTextoComSinal(texto), 'dinheiro_invalido');
    },
  );
});

describe('Dinheiro.deNumeric (Decimal do Prisma por toFixed(2), nunca toNumber)', () => {
  it.each([
    ['1234.56', 123456n],
    ['-0.01', -1n],
    ['0', 0n],
    ['9999999999999.99', MAXIMO],
    ['-9999999999999.99', -MAXIMO],
    ['0.1', 10n],
  ])('RN-06: Decimal("%s") → %s centavos', (texto, esperado) => {
    expect(Dinheiro.deNumeric(new Decimal(texto)).centavos).toBe(esperado);
  });

  it('RN-06: não chama toNumber() (ponto flutuante)', () => {
    const numeric = {
      toFixed: (casas: number): string => (casas === 2 ? '1234.56' : 'casas erradas'),
      isFinite: (): boolean => true,
      decimalPlaces: (): number => 2,
      toNumber: (): number => {
        throw new Error('toNumber não pode ser usado');
      },
    };
    expect(Dinheiro.deNumeric(numeric).centavos).toBe(123456n);
  });

  it.each([
    ['mais de 2 casas (1.234)', '1.234'],
    ['infinito', 'Infinity'],
    ['NaN', 'NaN'],
    ['acima de numeric(15,2)', '10000000000000.00'],
  ])('RN-06: Decimal com %s é erro do servidor (Error, não ErroValidacao)', (_nome, texto) => {
    expect(() => Dinheiro.deNumeric(new Decimal(texto))).toThrow(Error);
    expect(() => Dinheiro.deNumeric(new Decimal(texto))).not.toThrow(ErroValidacao);
  });
});

describe('Dinheiro.deNumeric com ValorNumeric falso (fronteira de tipo)', () => {
  const falso = (texto: string, casas: number, finito = true): ValorNumeric => ({
    toFixed: (): string => texto,
    isFinite: (): boolean => finito,
    decimalPlaces: (): number => casas,
  });

  it('RN-06: valor válido com 2 casas funciona', () => {
    expect(Dinheiro.deNumeric(falso('-1234.56', 2)).centavos).toBe(-123456n);
  });

  it.each([
    ['3 casas', falso('1.23', 3)],
    ['não finito', falso('0.00', 0, false)],
    ['fora de numeric(15,2)', falso('10000000000000.00', 2)],
  ])('RN-06: %s é Error simples (500), não ErroValidacao', (_nome, valor) => {
    expect(() => Dinheiro.deNumeric(valor)).toThrow(Error);
    expect(() => Dinheiro.deNumeric(valor)).not.toThrow(ErroValidacao);
  });

  it('RN-06: number (ponto flutuante) não compila como ValorNumeric', () => {
    // @ts-expect-error number não tem isFinite() nem decimalPlaces() como métodos
    expect(() => Dinheiro.deNumeric(12.5)).toThrow();
  });

  it('o retorno de distribuir é somente leitura', () => {
    // @ts-expect-error readonly Dinheiro[] não é atribuível a Dinheiro[] (mutável)
    const partes: Dinheiro[] = centavos(100n).distribuir(2);
    expect(partes).toHaveLength(2);
  });
});

describe('Dinheiro.paraDecimal, toJSON e toString', () => {
  it.each([
    [123456n, '1234.56'],
    [5n, '0.05'],
    [100n, '1.00'],
    [0n, '0.00'],
    [-1n, '-0.01'],
    [-12345n, '-123.45'],
    [MAXIMO, '9999999999999.99'],
    [-MAXIMO, '-9999999999999.99'],
  ])('RN-06: %s centavos → "%s"', (valor, esperado) => {
    expect(centavos(valor).paraDecimal()).toBe(esperado);
  });

  it.each([0n, 1n, -1n, 5n, 99n, 100n, 123456n, -12345n, MAXIMO, -MAXIMO])(
    'RN-06: ida e volta de %s centavos por texto',
    (valor) => {
      expect(Dinheiro.deTextoComSinal(centavos(valor).paraDecimal()).centavos).toBe(valor);
    },
  );

  it('JSON.stringify não quebra com bigint e sai string decimal', () => {
    const corpo = { valor: centavos(123456n), saldo: centavos(-1n), lista: [Dinheiro.zero()] };
    expect(JSON.stringify(corpo)).toBe('{"valor":"1234.56","saldo":"-0.01","lista":["0.00"]}');
  });

  it('toString sai com o símbolo e o decimal', () => {
    expect(centavos(123456n).toString()).toBe('R$ 1234.56');
    expect(String(centavos(-5n))).toBe('R$ -0.05');
  });
});
