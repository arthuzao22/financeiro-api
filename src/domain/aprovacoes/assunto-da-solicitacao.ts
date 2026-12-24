import type { ExcessoPedido } from './excesso-pedido.js';

/** O que se decide: o título inteiro ou o excesso de multa e juros de uma parcela (D74). */
export type AssuntoDaSolicitacao = 'titulo' | 'excesso';

/** O único lugar que separa os dois: o que muda entre eles vem de um mapa por assunto. */
export function assuntoDe({ excesso }: { readonly excesso: ExcessoPedido | null }): AssuntoDaSolicitacao {
  return excesso === null ? 'titulo' : 'excesso';
}
