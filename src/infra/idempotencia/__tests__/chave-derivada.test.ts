import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { chaveDerivada } from '../chave-derivada.js';

const partes = { usuarioId: 'u1', operacao: 'baixas.registrar', chave: 'chave-0001', perna: 'unica' };

describe('chaveDerivada', () => {
  it('é o SHA-256 das quatro partes, nesta ordem, e se repete', () => {
    const esperada = createHash('sha256')
      .update('["u1","baixas.registrar","chave-0001","unica"]')
      .digest('hex');
    expect(chaveDerivada(partes)).toBe(esperada);
    expect(chaveDerivada({ ...partes })).toBe(esperada);
  });

  it.each(['usuarioId', 'operacao', 'chave', 'perna'])('muda com %s', (parte) => {
    expect(chaveDerivada({ ...partes, [parte]: 'outra' })).not.toBe(chaveDerivada(partes));
  });

  it.each(['|', ':', '","', ' '])('o separador %s dentro de uma parte não confunde com a vizinha', (s) => {
    const a = chaveDerivada({ ...partes, chave: `a${s}b`, perna: 'c' });
    const b = chaveDerivada({ ...partes, chave: 'a', perna: `b${s}c` });
    expect(a).not.toBe(b);
  });
});
