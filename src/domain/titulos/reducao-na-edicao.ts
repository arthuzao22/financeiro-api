import type { PlanoDeEdicao, TituloEmEdicao } from './edicao-do-titulo.js';
import type { TipoDoTitulo } from './titulo.maquina.js';

export interface TituloComValor extends Pick<TituloEmEdicao, 'valorTotal'> {
  readonly tipo: TipoDoTitulo;
}

/**
 * A edição reduz o valor do título a receber (D96): a soma das parcelas que ficam é menor que o total de
 * antes, por um centavo que seja, também quando uma parcela sai. Redividir o mesmo total e aumentar não
 * contam, nem título a pagar.
 */
export function valorReduzido(atual: TituloComValor, plano: Pick<PlanoDeEdicao, 'valorTotal'>): boolean {
  return atual.tipo === 'receber' && atual.valorTotal.maiorQue(plano.valorTotal);
}
