import { describe, expect, it } from 'vitest';
import { compararConta } from '../conta-do-arquivo.js';
import { dataDoCsv, dataDoOfx } from '../data-do-extrato.js';
import { conferirSaldoInformado } from '../saldo-informado.js';
import { valorDoCsv, valorDoOfx } from '../valor-do-extrato.js';
import { centavos, dia } from './apoio.js';

const comparar = (numeroNoArquivo: string, numero: string, agencia: string | null = null): string =>
  compararConta(
    { banco: null, agencia: null, numero: numeroNoArquivo, tipo: null },
    { tipo: 'banco', agencia, numero },
  );

describe('conta do arquivo: zeros, X e agência (cenário 13)', () => {
  it.each([
    ['CX 12345-6', '12345-6', null, 'confere'],
    ['12345-6 CX', '12345-6', null, 'confere'],
    ['1234/X', '1234-X', null, 'confere'],
    ['12345/6', '1234/5', null, 'diverge'],
    ['1231234-5', '1234-5', '123', 'confere'],
    ['43211234-5', '1234-5', '4321/0', 'confere'],
    ['0000001234X', '1234-X', null, 'confere'],
    ['12345-0', '12345', null, 'confere'],
    ['12345-X', '12345-0', null, 'diverge'],
    ['0000', '12345-6', null, 'nao_informada'],
    ['00012345-6', '2345-6', '1', 'diverge'],
    ['0001123456', '12345-6', '0001', 'confere'],
    ['0002123456', '12345-6', '0001', 'diverge'],
  ])('arquivo %s, escolhida %s (agência %s): %s', (...[noArquivo, numero, agencia, esperado]) => {
    expect(comparar(noArquivo, numero, agencia)).toBe(esperado);
  });

  // Agência curta casaria com o começo de outra conta e dispensaria a confirmação da D98.
  it.each([
    ['12345-6', '2345-6', '1'],
    ['12345-6', '345-6', '12'],
    ['12345-6', '345-6', '1-2'],
    ['12345-6', '45-6', '12-3'],
  ])('arquivo %s não é a conta %s da agência %s', (noArquivo, numero, agencia) => {
    expect(comparar(noArquivo, numero, agencia)).toBe('diverge');
  });
});

describe('data e valor no limite', () => {
  it('o ano 2000 vale; dia que não existe, não', () => {
    expect(dataDoOfx('20000101')).toEqual(dia('2000-01-01'));
    expect(dataDoCsv('29/02/28', 'dd/mm/aa')).toEqual(dia('2028-02-29'));
    expect(dataDoCsv('29/02/2026', 'dd/mm/aaaa')).toBe('data_invalida');
    expect(dataDoOfx('10122026')).toBe('data_invalida');
  });

  it('o maior valor e um centavo saem exatos, com sinal', () => {
    expect(valorDoCsv('(9.999.999.999.999,99)', 'virgula')).toEqual(centavos(-999_999_999_999_999n));
    expect(valorDoCsv('10.000.000.000.000,00', 'virgula')).toBe('valor_fora_do_limite');
    expect(valorDoCsv('0,01-', 'virgula')).toEqual(centavos(-1n));
    expect(valorDoOfx('-0,01')).toEqual(centavos(-1n));
    expect(valorDoOfx('-0.00')).toEqual(centavos(0n));
  });
});

describe('saldo informado no dia do corte (decisão 14)', () => {
  it('confere com as linhas do próprio dia', () => {
    const abertura = { saldo: centavos(100_000n), corte: dia('2026-12-10') };
    const linhas = [
      { data: dia('2026-12-10'), valor: centavos(-2_500n) },
      { data: dia('2026-12-11'), valor: centavos(-1n) },
    ];
    const informado = { valor: centavos(97_500n), data: dia('2026-12-10') };
    expect(conferirSaldoInformado(informado, abertura, linhas)?.diferenca.centavos).toBe(0n);
  });
});
