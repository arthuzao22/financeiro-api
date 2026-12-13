import { describe, expect, it } from 'vitest';
import { novoUuidV7 } from '../uuid-v7.js';

const FORMATO_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const INSTANTE = Date.UTC(2026, 11, 13, 12, 0, 0);

/** Os 48 bits iniciais são os milissegundos (RFC 9562). */
function milissegundosDo(uuid: string): number {
  return Number.parseInt(uuid.replace(/-/g, '').slice(0, 12), 16);
}

describe('novoUuidV7 (RFC 9562)', () => {
  it('tem o formato do UUIDv7: versão 7 e variante RFC', () => {
    for (let i = 0; i < 100; i++) expect(novoUuidV7()).toMatch(FORMATO_V7);
  });

  it('os 48 bits iniciais são o instante informado', () => {
    expect(milissegundosDo(novoUuidV7(INSTANTE))).toBe(INSTANTE);
    expect(novoUuidV7(INSTANTE).slice(0, 13)).toBe('01a26f46-2e00');
  });

  it('sem instante, usa o relógio atual', () => {
    const antes = Date.now();
    const uuid = novoUuidV7();
    expect(milissegundosDo(uuid)).toBeGreaterThanOrEqual(antes);
    expect(milissegundosDo(uuid)).toBeLessThanOrEqual(Date.now());
  });

  it('ordenável: instantes crescentes dão textos crescentes', () => {
    const ids = [0, 1, 2, 1000, 60_000].map((desvio) => novoUuidV7(INSTANTE + desvio));
    expect([...ids].sort()).toEqual(ids);
  });

  it('no mesmo milissegundo, os bits aleatórios diferem', () => {
    const ids = new Set(Array.from({ length: 500 }, () => novoUuidV7(INSTANTE)));
    expect(ids.size).toBe(500);
  });
});
