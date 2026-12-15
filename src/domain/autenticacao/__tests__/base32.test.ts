import { describe, expect, it } from 'vitest';
import { Base32 } from '../base32.js';

/** RFC 4648 §10, sem o preenchimento `=`. */
const VETORES: readonly (readonly [string, string])[] = [
  ['', ''],
  ['f', 'MY'],
  ['fo', 'MZXQ'],
  ['foo', 'MZXW6'],
  ['foob', 'MZXW6YQ'],
  ['fooba', 'MZXW6YTB'],
  ['foobar', 'MZXW6YTBOI'],
];

describe('Base32 (RFC 4648)', () => {
  it.each(VETORES)('codifica %j como %j', (texto, base32) => {
    expect(Base32.codificar(Buffer.from(texto))).toBe(base32);
  });

  it.each(VETORES)('decodifica %j de volta', (texto, base32) => {
    expect(Base32.decodificar(base32).toString()).toBe(texto);
  });

  it('aceita minúsculas e preenchimento final', () => {
    expect(Base32.decodificar('mzxw6ytboi======').toString()).toBe('foobar');
  });

  it('ida e volta com bytes arbitrários (20 bytes, como o segredo TOTP)', () => {
    const bytes = Buffer.from(Array.from({ length: 20 }, (_, i) => (i * 37 + 251) % 256));
    const codificado = Base32.codificar(bytes);
    expect(codificado).toHaveLength(32);
    expect(Base32.decodificar(codificado).equals(bytes)).toBe(true);
  });

  it('recusa caractere fora do alfabeto', () => {
    for (const invalido of ['MZ1W', 'MZ0W', 'MZ W', 'M=ZW']) {
      expect(() => Base32.decodificar(invalido), invalido).toThrow('Texto fora do alfabeto Base32.');
    }
  });
});
