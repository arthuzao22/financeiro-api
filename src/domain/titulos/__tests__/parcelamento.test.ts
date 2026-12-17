import { describe, expect, it } from 'vitest';
import { Parcelamento } from '../parcelamento.js';
import type { UnidadeDoIntervalo } from '../intervalo-do-parcelamento.js';
import { capturarRegra, centavos, data } from './apoio.js';

const mensal = { unidade: 'meses' as const, quantidade: 1 };

function iguais(total: number, quantidade: number): Parcelamento {
  return Parcelamento.emPartesIguais({
    total: centavos(total),
    quantidade,
    primeiroVencimento: data('2027-01-31'),
    intervalo: mensal,
  });
}

const valores = (parcelamento: Parcelamento): bigint[] => parcelamento.parcelas.map((p) => p.valor.centavos);

describe('Parcelamento: partes iguais (D21, D50 a, RN-06)', () => {
  it.each([
    [10000, 3, [3333n, 3333n, 3334n]],
    [200, 3, [66n, 66n, 68n]],
    [15000, 1, [15000n]],
    [3, 3, [1n, 1n, 1n]],
  ])('RN-06: %i em %i → resto na última', (total, quantidade, esperado) => {
    expect(valores(iguais(total, quantidade))).toEqual(esperado);
  });

  it('RN-06: 100000 em 12 → 8333 × 11 e 8337', () => {
    expect(valores(iguais(100000, 12))).toEqual([...Array<bigint>(11).fill(8333n), 8337n]);
  });

  it.each([
    [1, 3],
    [2, 3],
    [10000, 0],
    [10000, 361],
  ])('%i em %i → parcelamento_invalido', (total, quantidade) => {
    const erro = capturarRegra(() => iguais(total, quantidade));
    expect(erro.codigo).toBe('parcelamento_invalido');
    expect(erro.status).toBe(422);
  });

  interface CasoDeVencimento {
    readonly primeiro: string;
    readonly unidade: UnidadeDoIntervalo;
    readonly passo: number;
    readonly esperado: string[];
  }

  it.each<CasoDeVencimento>([
    {
      primeiro: '2027-01-31',
      unidade: 'meses',
      passo: 1,
      esperado: ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'],
    },
    { primeiro: '2028-01-31', unidade: 'meses', passo: 1, esperado: ['2028-01-31', '2028-02-29'] },
    {
      primeiro: '2027-11-30',
      unidade: 'meses',
      passo: 1,
      esperado: ['2027-11-30', '2027-12-30', '2028-01-30'],
    },
    {
      primeiro: '2027-01-31',
      unidade: 'dias',
      passo: 30,
      esperado: ['2027-01-31', '2027-03-02', '2027-04-01'],
    },
  ])('vencimentos a partir de $primeiro, $unidade × $passo', ({ primeiro, unidade, passo, esperado }) => {
    const parcelamento = Parcelamento.emPartesIguais({
      total: centavos(100000),
      quantidade: esperado.length,
      primeiroVencimento: data(primeiro),
      intervalo: { unidade, quantidade: passo },
    });
    expect(parcelamento.parcelas.map((p) => p.vencimento.paraTexto())).toEqual(esperado);
    expect(parcelamento.parcelas.map((p) => p.numero)).toEqual(esperado.map((_, i) => i + 1));
  });

  it.each([
    ['dias', 0],
    ['dias', 366],
    ['meses', 13],
  ] as const)('intervalo %s %i → parcelamento_invalido', (unidade, quantidade) => {
    const erro = capturarRegra(() =>
      Parcelamento.emPartesIguais({
        total: centavos(100),
        quantidade: 2,
        primeiroVencimento: data('2027-01-31'),
        intervalo: { unidade, quantidade },
      }),
    );
    expect(erro.codigo).toBe('parcelamento_invalido');
  });
});

describe('Parcelamento: manual (D50 a)', () => {
  it('numera pela ordem do vencimento e soma o total', () => {
    const parcelamento = Parcelamento.manual([
      { valor: centavos(700), vencimento: data('2027-03-10') },
      { valor: centavos(300), vencimento: data('2027-02-10') },
    ]);
    expect(parcelamento.total.centavos).toBe(1000n);
    expect(parcelamento.parcelas.map((p) => [p.numero, p.vencimento.paraTexto(), p.valor.centavos])).toEqual([
      [1, '2027-02-10', 300n],
      [2, '2027-03-10', 700n],
    ]);
  });

  it('parcela zero ou lista vazia → parcelamento_invalido', () => {
    expect(capturarRegra(() => Parcelamento.manual([])).codigo).toBe('parcelamento_invalido');
    const zero = [{ valor: centavos(0), vencimento: data('2027-02-10') }];
    expect(capturarRegra(() => Parcelamento.manual(zero)).codigo).toBe('parcelamento_invalido');
  });
});
