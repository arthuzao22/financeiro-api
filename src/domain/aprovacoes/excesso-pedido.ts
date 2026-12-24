import type { Dinheiro } from '../valores/dinheiro.js';

/** Multa e juros que se pede para pagar acima do limite da parcela (D71, D74), como na hora do pedido. */
export interface ExcessoPedido {
  /** Multa e juros calculados pela regra do título. */
  readonly previsto: Dinheiro;
  /** Até onde se paga sem pedir. Pode ser menor que o previsto (D75 b). */
  readonly limite: Dinheiro;
  /** Multa e juros acumulados da parcela que se quer poder pagar; sempre acima do limite. */
  readonly teto: Dinheiro;
}

/** D74 f: o que passa do limite. */
export function valorDoExcesso({ teto, limite }: ExcessoPedido): Dinheiro {
  return teto.subtrair(limite);
}
