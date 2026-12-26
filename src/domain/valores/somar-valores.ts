import { Dinheiro } from './dinheiro.js';

/** Lista vazia = zero. */
export const somarValores = (valores: readonly Dinheiro[]): Dinheiro =>
  valores.reduce((total, valor) => total.somar(valor), Dinheiro.zero());
