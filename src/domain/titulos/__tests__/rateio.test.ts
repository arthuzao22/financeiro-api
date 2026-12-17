import { describe, expect, it } from 'vitest';
import { Rateio, type LinhaPorPercentual } from '../rateio.js';
import { capturarRegra, centavos, pct } from './apoio.js';

function linhas(...percentuais: string[]): LinhaPorPercentual[] {
  return percentuais.map((p, i) => ({
    categoriaId: `cat-${String(i)}`,
    centroDeCustoId: null,
    percentual: pct(p),
  }));
}

const valores = (rateio: Rateio): bigint[] => rateio.linhas.map((l) => l.valor.centavos);

describe('Rateio por percentual (D50 b, RN-06, D23)', () => {
  it.each([
    [10000, ['33.33', '33.33', '33.34'], [3333n, 3333n, 3334n]],
    [10, ['33.33', '33.33', '33.34'], [3n, 3n, 4n]],
    [10000, ['33.3333', '33.3333', '33.3334'], [3333n, 3333n, 3334n]],
    [100, ['66.6667', '33.3333'], [67n, 33n]],
  ])('RN-06: %i com %s', (total, percentuais, esperado) => {
    const rateio = Rateio.porPercentual(centavos(total), linhas(...percentuais));
    expect(valores(rateio)).toEqual(esperado);
    expect(rateio.fecha(centavos(total))).toBe(true);
    expect(rateio.modo).toBe('percentual');
  });

  it.each([
    [1, ['50', '50'], 'rateio_linha_sem_valor'],
    [3, ['20', '20', '20', '20', '20'], 'rateio_linha_sem_valor'],
    [10000, ['99.99'], 'rateio_nao_fecha'],
    [10000, ['100', '0'], 'rateio_linha_sem_valor'],
  ])('%i com %s → %s', (total, percentuais, codigo) => {
    const erro = capturarRegra(() => Rateio.porPercentual(centavos(total), linhas(...percentuais)));
    expect(erro.codigo).toBe(codigo);
    expect(erro.status).toBe(422);
  });

  it('par categoria + centro repetido → rateio_linha_repetida', () => {
    const repetidas = [
      { categoriaId: 'a', centroDeCustoId: 'c', percentual: pct('50') },
      { categoriaId: 'a', centroDeCustoId: 'c', percentual: pct('50') },
    ];
    expect(capturarRegra(() => Rateio.porPercentual(centavos(100), repetidas)).codigo).toBe(
      'rateio_linha_repetida',
    );
  });
});

describe('Rateio por valor (D50 b)', () => {
  it('fecha com a soma exata; percentual nulo', () => {
    const rateio = Rateio.porValor(centavos(10000), [
      { categoriaId: 'a', centroDeCustoId: null, valor: centavos(4000) },
      { categoriaId: 'a', centroDeCustoId: 'c', valor: centavos(6000) },
    ]);
    expect(rateio.linhas.map((l) => l.percentual)).toEqual([null, null]);
    expect(rateio.fecha(centavos(10000))).toBe(true);
    expect(rateio.fecha(centavos(9999))).toBe(false);
  });

  it('5000 + 4999 de 10000 → rateio_nao_fecha', () => {
    const erro = capturarRegra(() =>
      Rateio.porValor(centavos(10000), [
        { categoriaId: 'a', centroDeCustoId: null, valor: centavos(5000) },
        { categoriaId: 'b', centroDeCustoId: null, valor: centavos(4999) },
      ]),
    );
    expect(erro.codigo).toBe('rateio_nao_fecha');
  });

  it('partes iguais (D21): 10 em 3 → 3 · 3 · 4', () => {
    const destinos = ['a', 'b', 'c'].map((categoriaId) => ({ categoriaId, centroDeCustoId: null }));
    expect(valores(Rateio.emPartesIguais(centavos(10), destinos))).toEqual([3n, 3n, 4n]);
  });
});
