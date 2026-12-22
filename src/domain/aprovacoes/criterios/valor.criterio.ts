import type { CriterioDaRegra } from '../criterio-da-regra.js';
import type { CondicoesDaRegra } from '../regra-de-aprovacao.js';
import type { TituloParaAprovacao } from '../titulo-para-aprovacao.js';

/**
 * O total do título está na faixa, com os dois limites inclusivos. Conta o total mesmo quando a
 * regra tem categoria: dividir o rateio não escapa da alçada.
 */
export class ValorCriterio implements CriterioDaRegra {
  atende(regra: CondicoesDaRegra, titulo: TituloParaAprovacao): boolean {
    const { valorMinimo, valorMaximo } = regra;
    const total = titulo.valorTotal;
    return (
      (valorMinimo === null || total.maiorOuIgual(valorMinimo)) &&
      (valorMaximo === null || total.menorOuIgual(valorMaximo))
    );
  }
}
