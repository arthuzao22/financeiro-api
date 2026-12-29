import { describe, expect, it } from 'vitest';
import { capturarAppError } from '../../estados/__tests__/capturar-app-error.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import { exigirSomaIgual, LadoDaConciliacao } from '../lado-da-conciliacao.js';

const lado = (...centavos: readonly bigint[]): LadoDaConciliacao =>
  LadoDaConciliacao.de(centavos.map((valor) => ({ valor: Dinheiro.deCentavos(valor) })));

const recusa = (extrato: LadoDaConciliacao, livro: LadoDaConciliacao): unknown => {
  const { status, codigo, detalhes } = capturarAppError(() => {
    exigirSomaIgual(extrato, livro);
  });
  return { status, codigo, detalhes };
};

describe('LadoDaConciliacao', () => {
  it('entradas e saídas sem sinal; total com sinal', () => {
    const { entradas, saidas, total } = lado(10_000n, -290n, -10n);
    expect([entradas, saidas, total].map(({ centavos }) => centavos)).toEqual([10_000n, 300n, 9_700n]);
  });
});

describe('RN-20: exigirSomaIgual', () => {
  it.each([
    ['1:1', lado(-100_000n), lado(-100_000n)],
    ['N:N', lado(-15_000n, -25_000n), lado(-10_000n, -30_000n)],
    ['líquido', lado(9_710n), lado(10_000n, -290n)],
    ['zero dos dois lados', lado(-5_000_000n, 5_000_000n), lado(-1_000n, 1_000n)],
  ])('%s', (_caso, extrato, livro) => {
    expect(() => {
      exigirSomaIgual(extrato, livro);
    }).not.toThrow();
  });

  it.each([
    ['um centavo', [-100_000n, -99_999n], ['-1000.00', '-999.99', '-0.01']],
    ['tarifa faltando', [-101_290n, -100_000n], ['-1012.90', '-1000.00', '-12.90']],
    ['sinal trocado', [5_000n, -5_000n], ['50.00', '-50.00', '100.00']],
  ])('%s: 422 com a diferença, extrato menos livro', (_caso, [extrato = 0n, livro = 0n], esperado) => {
    const [totalDoExtrato, totalDoLivro, diferenca] = esperado;
    expect(recusa(lado(extrato), lado(livro))).toEqual({
      status: 422,
      codigo: 'conciliacao_soma_diferente',
      detalhes: { totalDoExtrato, totalDoLivro, diferenca },
    });
  });
});
