import { describe, expect, it } from 'vitest';
import { assuntoDe } from '../assunto-da-solicitacao.js';
import { valorDoExcesso, type ExcessoPedido } from '../excesso-pedido.js';
import { centavos } from './apoio.js';

const pedido = (previsto: number, limite: number, teto: number): ExcessoPedido => ({
  previsto: centavos(previsto),
  limite: centavos(limite),
  teto: centavos(teto),
});

describe('valorDoExcesso (D74 f)', () => {
  it.each<[string, ExcessoPedido, bigint]>([
    ['previsto 23,33, limite 43,33, teto 60,00', pedido(2333, 4333, 6000), 1667n],
    ['um centavo acima do limite', pedido(0, 4333, 4334), 1n],
    ['D75 b: o previsto passa do limite e não conta', pedido(9000, 5000, 9000), 4000n],
    ['limite zero: o teto inteiro', pedido(0, 0, 123), 123n],
  ])('%s', (_caso, valores, esperado) => {
    expect(valorDoExcesso(valores).centavos).toBe(esperado);
  });
});

describe('assuntoDe', () => {
  it('com pedido de excesso é excesso; sem, é o título', () => {
    expect(assuntoDe({ excesso: pedido(0, 0, 1) })).toBe('excesso');
    expect(assuntoDe({ excesso: null })).toBe('titulo');
  });
});
