import { describe, expect, it } from 'vitest';
import { ErroRegra } from '../../../shared/errors/index.js';
import {
  MAXIMO_DE_LINHAS_DO_RATEIO,
  Rateio,
  type DestinoDoRateio,
  type LinhaPorPercentual,
  type LinhaPorValor,
} from '../rateio.js';
import { capturarRegra, centavos, pct } from './apoio.js';

const destinos = (n: number): DestinoDoRateio[] =>
  Array.from({ length: n }, (_, i) => ({ categoriaId: `cat-${String(i)}`, centroDeCustoId: null }));

function porPercentual(...percentuais: string[]): LinhaPorPercentual[] {
  return destinos(percentuais.length).map((d, i) => ({ ...d, percentual: pct(percentuais[i] ?? '0') }));
}

const valores = (rateio: Rateio): bigint[] => rateio.linhas.map((l) => l.valor.centavos);

describe('Rateio: quantidade de linhas (D50 b: até 100)', () => {
  it('100 linhas de 1% sobre 10000 → 100 × 100; soma fecha', () => {
    const rateio = Rateio.porPercentual(centavos(10000), porPercentual(...Array<string>(100).fill('1')));
    expect(rateio.linhas).toHaveLength(MAXIMO_DE_LINHAS_DO_RATEIO);
    expect(valores(rateio)).toEqual(Array<bigint>(100).fill(100n));
    expect(rateio.fecha(centavos(10000))).toBe(true);
  });

  it('100 linhas por valor e em partes iguais são aceitas', () => {
    const linhas: LinhaPorValor[] = destinos(100).map((d) => ({ ...d, valor: centavos(1) }));
    expect(Rateio.porValor(centavos(100), linhas).total().centavos).toBe(100n);
    expect(valores(Rateio.emPartesIguais(centavos(10000), destinos(100)))).toEqual(
      Array<bigint>(100).fill(100n),
    );
  });

  it.each([
    ['101 linhas', 101],
    ['0 linhas', 0],
  ])('%s → Error de programação (o validator barra antes com 400), não 422', (_, n) => {
    const tentativas = [
      () => Rateio.emPartesIguais(centavos(100000), destinos(n)),
      () =>
        Rateio.porValor(
          centavos(100000),
          destinos(n).map((d) => ({ ...d, valor: centavos(1) })),
        ),
      () =>
        Rateio.porPercentual(
          centavos(100000),
          destinos(n).map((d) => ({ ...d, percentual: pct('1') })),
        ),
    ];
    for (const tentativa of tentativas) {
      expect(tentativa).toThrow(Error);
      expect(tentativa).not.toThrow(ErroRegra);
    }
  });
});

describe('Rateio por percentual: 4 casas e arredondamento (D23, RN-06)', () => {
  it.each([
    ['RN-06: 1000000 com 0,0001% / 99,9999% → 1 · 999999', 1000000, ['0.0001', '99.9999'], [1n, 999999n]],
    ['RN-06: 5 com 50/50 → 2,5 vai ao par (2) e a última leva 3', 5, ['50', '50'], [2n, 3n]],
    ['RN-06: 7 com 50/50 → 3,5 vai ao par (4) e a última leva 3', 7, ['50', '50'], [4n, 3n]],
    ['RN-06: 5 com 30/30/40 → 2 · 2 · 1', 5, ['30', '30', '40'], [2n, 2n, 1n]],
    ['RN-06: 100000 com 12,3456/87,6544', 100000, ['12.3456', '87.6544'], [12346n, 87654n]],
    ['uma linha de 100% leva tudo', 12345, ['100'], [12345n]],
  ])('%s', (...[, total, percentuais, esperado]) => {
    const rateio = Rateio.porPercentual(centavos(total), porPercentual(...percentuais));
    expect(valores(rateio)).toEqual(esperado);
    expect(rateio.linhas.map((l) => l.percentual?.paraDecimal())).toEqual(
      percentuais.map((p) => pct(p).paraDecimal()),
    );
  });

  it.each([
    ['0,0001% de 10000 dá 0,01 → 0', 10000, ['0.0001', '99.9999'], 'rateio_linha_sem_valor'],
    [
      'última linha zerada pelo arredondamento das anteriores',
      2,
      ['33.33', '33.33', '33.34'],
      'rateio_linha_sem_valor',
    ],
    ['soma 100,0001%', 10000, ['50', '50.0001'], 'rateio_nao_fecha'],
    ['soma 99,9999%', 10000, ['50', '49.9999'], 'rateio_nao_fecha'],
    ['soma 110%', 10000, ['60', '50'], 'rateio_nao_fecha'],
    ['linha 0%', 10000, ['0', '100'], 'rateio_linha_sem_valor'],
  ])('%s → %s', (...[, total, percentuais, codigo]) => {
    const erro = capturarRegra(() => Rateio.porPercentual(centavos(total), porPercentual(...percentuais)));
    expect([erro.codigo, erro.status]).toEqual([codigo, 422]);
  });

  it('propriedade: a soma das linhas é sempre o total (amostra de totais com 3 linhas 33,3333/33,3333/33,3334)', () => {
    const totais = Array.from({ length: 500 }, (_, i) => 3 + i * 7919);
    const naoFecham = totais.filter(
      (total) =>
        !Rateio.porPercentual(centavos(total), porPercentual('33.3333', '33.3333', '33.3334')).fecha(
          centavos(total),
        ),
    );
    expect(naoFecham).toEqual([]);
  });
});

describe('Rateio em partes iguais e por valor (D21, D50 b)', () => {
  it.each([
    [10000, 7, [...Array<bigint>(6).fill(1428n), 1432n]],
    [100, 3, [33n, 33n, 34n]],
    [1, 1, [1n]],
  ])('RN-06: %i em %i partes → resto na última', (total, n, esperado) => {
    const rateio = Rateio.emPartesIguais(centavos(total), destinos(n));
    expect(valores(rateio)).toEqual(esperado);
    expect(rateio.modo).toBe('valor');
    expect(rateio.linhas.every((l) => l.percentual === null)).toBe(true);
  });

  it('partes iguais com total menor que as linhas → rateio_linha_sem_valor', () => {
    expect(capturarRegra(() => Rateio.emPartesIguais(centavos(99), destinos(100))).codigo).toBe(
      'rateio_linha_sem_valor',
    );
  });

  it.each([
    ['linha zero', [0, 10000], 'rateio_linha_sem_valor'],
    ['linha negativa', [-1, 10001], 'rateio_linha_sem_valor'],
    ['soma acima do total', [5000, 5001], 'rateio_nao_fecha'],
  ])('por valor, %s → %s', (_, partes, codigo) => {
    const linhas = destinos(partes.length).map((d, i) => ({ ...d, valor: centavos(partes[i] ?? 0) }));
    expect(capturarRegra(() => Rateio.porValor(centavos(10000), linhas)).codigo).toBe(codigo);
  });
});

describe('Rateio: par categoria + centro de custo (D50 b → rateio_linha_repetida)', () => {
  const comPercentual = (lista: DestinoDoRateio[]): LinhaPorPercentual[] =>
    lista.map((d) => ({ ...d, percentual: pct(String(100 / lista.length)) }));

  it.each([
    [
      'mesma categoria, centro nulo nas duas',
      [
        { categoriaId: 'a', centroDeCustoId: null },
        { categoriaId: 'a', centroDeCustoId: null },
      ],
    ],
    [
      'mesma categoria e mesmo centro, não adjacentes',
      [
        { categoriaId: 'a', centroDeCustoId: 'c1' },
        { categoriaId: 'b', centroDeCustoId: 'c1' },
        { categoriaId: 'a', centroDeCustoId: 'c1' },
        { categoriaId: 'b', centroDeCustoId: null },
      ],
    ],
  ])('%s → recusa nos três modos', (_, lista) => {
    const linhasValor = lista.map((d) => ({ ...d, valor: centavos(100) }));
    expect(capturarRegra(() => Rateio.porPercentual(centavos(400), comPercentual(lista))).codigo).toBe(
      'rateio_linha_repetida',
    );
    expect(capturarRegra(() => Rateio.porValor(centavos(100 * lista.length), linhasValor)).codigo).toBe(
      'rateio_linha_repetida',
    );
    expect(capturarRegra(() => Rateio.emPartesIguais(centavos(400), lista)).codigo).toBe(
      'rateio_linha_repetida',
    );
  });

  it('mesma categoria com centros diferentes (um nulo) é aceito', () => {
    const rateio = Rateio.porValor(centavos(300), [
      { categoriaId: 'a', centroDeCustoId: null, valor: centavos(100) },
      { categoriaId: 'a', centroDeCustoId: 'c1', valor: centavos(100) },
      { categoriaId: 'a', centroDeCustoId: 'c2', valor: centavos(100) },
    ]);
    expect(rateio.linhas).toHaveLength(3);
  });

  it('a repetição é conferida antes da soma (lista que não fecha e repete → repetida)', () => {
    const erro = capturarRegra(() =>
      Rateio.porValor(centavos(10000), [
        { categoriaId: 'a', centroDeCustoId: null, valor: centavos(1) },
        { categoriaId: 'a', centroDeCustoId: null, valor: centavos(1) },
      ]),
    );
    expect(erro.codigo).toBe('rateio_linha_repetida');
  });
});
