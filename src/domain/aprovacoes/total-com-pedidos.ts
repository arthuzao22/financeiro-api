import type { Dinheiro } from '../valores/dinheiro.js';

/** Multa e juros de outra parcela do título; zero = nada pago, nenhum teto ou nenhum pedido. */
export interface EncargosDeOutraParcela {
  readonly pagos: Dinheiro;
  /** O teto aprovado e não derrubado. */
  readonly tetoVigente: Dinheiro;
  /** O teto do pedido que ainda não foi decidido. */
  readonly tetoPendente: Dinheiro;
}

export interface TituloComPedido {
  /** Soma das parcelas não canceladas. */
  readonly valorDoTitulo: Dinheiro;
  /** O teto que se pede agora para a parcela: já inclui o que ela pagou. */
  readonly teto: Dinheiro;
  readonly outras: readonly EncargosDeOutraParcela[];
}

const maior = (a: Dinheiro, b: Dinheiro): Dinheiro => (a.maiorQue(b) ? a : b);

/**
 * Até onde o título pode chegar se o pedido for aprovado: é o total que escolhe quem decide (D75 e, D77 a).
 * Em cada outra parcela conta o maior dos três valores, nunca a soma: o teto é acumulado e já inclui o que
 * foi pago.
 */
export function totalComPedidos({ valorDoTitulo, teto, outras }: TituloComPedido): Dinheiro {
  return outras.reduce(
    (total, { pagos, tetoVigente, tetoPendente }) =>
      total.somar(maior(pagos, maior(tetoVigente, tetoPendente))),
    valorDoTitulo.somar(teto),
  );
}
