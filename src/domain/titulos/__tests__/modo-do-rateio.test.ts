import { describe, expect, it } from 'vitest';
import { modoDoRateio } from '../rateio.js';
import { pct } from './apoio.js';

describe('modoDoRateio', () => {
  it('linhas com percentual → percentual', () => {
    expect(modoDoRateio([{ percentual: pct('60') }, { percentual: pct('40') }])).toBe('percentual');
  });

  it('linhas sem percentual → valor', () => {
    expect(modoDoRateio([{ percentual: null }, { percentual: null }])).toBe('valor');
  });
});
