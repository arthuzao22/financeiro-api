import type { CriterioDaRegra } from '../criterio-da-regra.js';
import type { CondicoesDaRegra } from '../regra-de-aprovacao.js';
import type { TituloParaAprovacao } from '../titulo-para-aprovacao.js';

/**
 * Categoria e centro de custo juntos: basta uma linha do rateio, mas a MESMA linha precisa casar os
 * dois (o par é a unidade do rateio, D50 b). A regra num pai cobre as descendentes.
 */
export class DestinoCriterio implements CriterioDaRegra {
  atende(regra: CondicoesDaRegra, titulo: TituloParaAprovacao): boolean {
    if (regra.categoriaIds.length === 0 && regra.centroDeCustoIds.length === 0) return true;
    return titulo.rateio.some(
      (linha) =>
        this.cobre(regra.categoriaIds, linha.categoriaComAncestrais) &&
        this.cobre(regra.centroDeCustoIds, linha.centroComAncestrais),
    );
  }

  private cobre(daRegra: readonly string[], daLinha: readonly string[]): boolean {
    return daRegra.length === 0 || daLinha.some((id) => daRegra.includes(id));
  }
}
