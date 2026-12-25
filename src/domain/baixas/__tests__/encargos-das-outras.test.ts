import { describe, expect, it } from 'vitest';
import { centavos } from '../../titulos/__tests__/apoio.js';
import { separarPorTeto } from '../encargos-das-outras.js';

/** [encargos, teto] de cada parcela → [contam, cobertos], em centavos. */
function separar(...parcelas: readonly (readonly [number, number])[]): readonly bigint[] {
  const { contam, cobertos } = separarPorTeto(
    parcelas.map(([encargos, teto]) => ({ encargos: centavos(encargos), teto: centavos(teto) })),
  );
  return [contam.centavos, cobertos.centavos];
}

describe('separarPorTeto (D77 h)', () => {
  it('no teto, ou abaixo dele, a parcela é coberta', () => {
    expect(separar([5000000, 5000000])).toEqual([0n, 5000000n]);
    expect(separar([4999999, 5000000])).toEqual([0n, 4999999n]);
  });

  it('a que passou do teto conta inteira, não só o que passou', () => {
    expect(separar([350000, 300000])).toEqual([350000n, 0n]);
  });

  it('sem teto conta; cada parcela se compara com o teto dela', () => {
    expect(separar([200000, 0], [300000, 300000], [100, 99])).toEqual([200100n, 300000n]);
    expect(separar()).toEqual([0n, 0n]);
  });
});
