import { describe, expect, it } from 'vitest';
import { GeradorDeAleatoriosNode } from '../gerador-de-aleatorios-node.js';

describe('GeradorDeAleatoriosNode', () => {
  it('devolve a quantidade pedida, diferente a cada chamada', () => {
    const gerador = new GeradorDeAleatoriosNode();
    const [a, b] = [gerador.bytes(20), gerador.bytes(20)];
    expect(a).toHaveLength(20);
    expect(a.equals(b)).toBe(false);
  });
});
