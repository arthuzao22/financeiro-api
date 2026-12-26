import { describe, expect, it } from 'vitest';
import type { TipoDeContaFinanceira } from '../../contas-financeiras/tipo-de-conta-financeira.js';
import { compararConta } from '../conta-do-arquivo.js';
import { dataDoCsv, dataDoOfx } from '../data-do-extrato.js';
import { ehLinhaDeSaldo } from '../linha-de-saldo.js';
import { conferirSaldoInformado } from '../saldo-informado.js';
import { valorDoCsv, valorDoOfx } from '../valor-do-extrato.js';
import { centavos, dia } from './apoio.js';

const texto = (lido: { toString(): string }): string => lido.toString();

describe('valor do OFX (cenários 1 a 3)', () => {
  it.each([
    ['-12.90', -1_290n],
    ['-12,90', -1_290n],
    ['+50', 5_000n],
    ['12.9', 1_290n],
    ['1.234,56', 123_456n],
    ['-1.234.567,89', -123_456_789n],
    ['000000000000000012.90', 1_290n],
    ['0.00', 0n],
    ['9999999999999.99', 999_999_999_999_999n],
  ])('%s vale %s centavos', (entrada, esperado) => {
    expect(valorDoOfx(entrada)).toEqual(centavos(esperado));
  });

  it.each([
    '0.500,00',
    '1.234',
    '10.999',
    '1.234.567',
    '12.34,56',
    '1,234.56',
    '--1',
    '1-',
    '',
    '1e5',
    'NaN',
    '0x10',
  ])('%s é recusado', (entrada) => {
    expect(valorDoOfx(entrada)).toBe('valor_invalido');
  });

  it('acima de numeric(15,2) é recusado', () => {
    expect(valorDoOfx('10000000000000.00')).toBe('valor_fora_do_limite');
  });
});

describe('valor do CSV (cenários 16 e 19)', () => {
  it.each([
    ['(200,00)', -20_000n],
    ['200,00-', -20_000n],
    ['-R$ 200,00', -20_000n],
    ['R$ -200,00', -20_000n],
    ['(R$ 200,00)', -20_000n],
    ['R$\u00a01.234,56', 123_456n],
    ['1.234', 123_400n],
    ['1234,5', 123_450n],
  ])('com vírgula, %s vale %s centavos', (entrada, esperado) => {
    expect(valorDoCsv(entrada, 'virgula')).toEqual(centavos(esperado));
  });

  it.each([
    '0.500',
    '000.500,00',
    '1.23,45',
    '1,234.56',
    '1,234',
    '-200,00-',
    '(-200,00)',
    '(200,00',
    '200,00)',
    '1 200,00',
    'D',
  ])('com vírgula, %s é recusado', (entrada) => {
    expect(valorDoCsv(entrada, 'virgula')).toBe('valor_invalido');
  });

  it('com ponto, a vírgula é o milhar', () => {
    expect(valorDoCsv('1,234.56', 'ponto')).toEqual(centavos(123_456n));
    expect(valorDoCsv('1,234', 'ponto')).toEqual(centavos(123_400n));
    expect(valorDoCsv('1.234,56', 'ponto')).toBe('valor_invalido');
    expect(valorDoCsv('0,500', 'ponto')).toBe('valor_invalido');
  });
});

describe('data do extrato (cenário 6)', () => {
  it.each(['20261210', '20261210000000', '20261210000000[-3:BRT]', '20261210233000[-3:BRT]'])(
    '%s é 10/12/2026, sem converter o fuso',
    (entrada) => {
      expect(texto(dataDoOfx(entrada))).toBe('2026-12-10');
    },
  );

  it.each([
    ['20261301', 'data_invalida'],
    ['20260229', 'data_invalida'],
    ['2026121', 'data_invalida'],
    ['00000000', 'data_invalida'],
    ['19991231', 'data_fora_do_limite'],
  ])('%s: %s', (entrada, codigo) => {
    expect(dataDoOfx(entrada)).toBe(codigo);
  });

  it('no CSV só vale o formato do mapeamento', () => {
    expect(texto(dataDoCsv('10/12/2026', 'dd/mm/aaaa'))).toBe('2026-12-10');
    expect(texto(dataDoCsv('10/12/26', 'dd/mm/aa'))).toBe('2026-12-10');
    expect(texto(dataDoCsv('10-12-2026', 'dd-mm-aaaa'))).toBe('2026-12-10');
    expect(texto(dataDoCsv('2026-12-10', 'aaaa-mm-dd'))).toBe('2026-12-10');
    expect(dataDoCsv('10/12/26', 'dd/mm/aaaa')).toBe('data_invalida');
    expect(dataDoCsv('12/31/2026', 'dd/mm/aaaa')).toBe('data_invalida');
  });
});

describe('linha de saldo (decisão 4)', () => {
  it.each([
    'SALDO',
    'Saldo Anterior',
    'SALDO DO DIA 10/12',
    'saldo disponível - 10/12/2026',
    'SALDO 2026-12-10',
    'S A L D O',
    'S A L D O  A N T E R I O R',
    'S.A.L.D.O ANTERIOR 10/12',
  ])('%s é', (entrada) => {
    expect(ehLinhaDeSaldo(entrada)).toBe(true);
  });

  it.each([
    'SALDO DEVEDOR ACORDO',
    'S A L D O DEVEDOR',
    'SALDOANTERIOR X',
    'S A L A',
    'PAGTO SALDO',
    'SALDO 99 99',
    '',
    '10/12/2026',
  ])('%s não é', (entrada) => {
    expect(ehLinhaDeSaldo(entrada)).toBe(false);
  });
});

describe('conta do arquivo (cenário 13)', () => {
  it.each([
    ['12345-6', '12345', null, 'confere'],
    ['12345', '12345-6', null, 'confere'],
    ['0000123456', '12345-6', null, 'confere'],
    ['0001 0000123456', '12345-6', '0001', 'confere'],
    ['4321000123456', '12345-6', '4321-0', 'confere'],
    ['12345-6', '99999', null, 'diverge'],
    ['12345-7', '12345-6', null, 'diverge'],
    ['123456-7', '23456-7', '0001', 'diverge'],
    ['1234-X', '1234-x', null, 'confere'],
    ['1234X', '1234', null, 'confere'],
    ['1234-X', '1234-5', null, 'diverge'],
    ['1234-X', '12345', null, 'diverge'],
    ['12345-6', '1234-5', null, 'diverge'],
    ['0001 0000001234-X', '1234-X', '0001', 'confere'],
    ['X', 'X', null, 'nao_informada'],
    ['12345-6', null, null, 'nao_informada'],
    ['----', '12345-6', null, 'nao_informada'],
  ])('arquivo %s, escolhida %s (agência %s): %s', (...[doArquivo, numero, agencia, esperado]) => {
    const conta = { banco: null, agencia: null, numero: doArquivo, tipo: null };
    expect(compararConta(conta, { tipo: 'banco', agencia, numero })).toBe(esperado);
  });
});

describe('tipo da conta do arquivo e da escolhida', () => {
  const comparar = (tipo: string | null, escolhida: TipoDeContaFinanceira, numero = '12345-6'): string =>
    compararConta(
      { banco: null, agencia: null, numero: '12345-6', tipo },
      { tipo: escolhida, agencia: null, numero },
    );

  it.each(['SAVINGS', 'savings', 'Poupança', 'MONEYMRKT', 'CD'])('%s só confere com aplicação', (tipo) => {
    expect(comparar(tipo, 'aplicacao')).toBe('confere');
    expect(comparar(tipo, 'banco')).toBe('diverge');
    expect(comparar(tipo, 'gateway')).toBe('diverge');
  });

  it('CHECKING não confere com aplicação', () => {
    expect(comparar('CHECKING', 'aplicacao')).toBe('diverge');
    expect(comparar('CHECKING', 'banco')).toBe('confere');
    expect(comparar('CHECKING', 'gateway')).toBe('confere');
  });

  it.each([null, '', 'CREDITLINE', 'OUTRA'])('tipo %s: decide só o número', (tipo) => {
    expect(comparar(tipo, 'aplicacao')).toBe('confere');
    expect(comparar(tipo, 'banco')).toBe('confere');
  });

  it('o tipo certo não salva o número errado nem a conta sem número', () => {
    expect(comparar('SAVINGS', 'aplicacao', '99999')).toBe('diverge');
    expect(comparar('SAVINGS', 'banco', '')).toBe('nao_informada');
  });
});

describe('saldo informado pelo banco (cenários 11 e 12)', () => {
  const abertura = { saldo: centavos(100_000n), corte: dia('2026-12-01') };
  const linhas = [
    { data: dia('2026-12-10'), valor: centavos(50_000n) },
    { data: dia('2026-12-15'), valor: centavos(-20_000n) },
    { data: dia('2026-12-16'), valor: centavos(-999n) },
  ];
  const conferir = (valor: bigint, data = '2026-12-15'): bigint | undefined =>
    conferirSaldoInformado({ valor: centavos(valor), data: dia(data) }, abertura, linhas)?.diferenca.centavos;

  it('bate com as linhas até a data, com ela dentro', () => {
    expect(conferir(130_000n)).toBe(0n);
  });

  it('mostra quanto falta', () => {
    expect(conferir(125_000n)).toBe(-5_000n);
  });

  it('não confere saldo de antes do corte', () => {
    expect(conferir(1n, '2026-11-30')).toBeUndefined();
  });
});
