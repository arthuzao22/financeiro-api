import type { CriterioDaRegra } from '../criterio-da-regra.js';
import type { CondicoesDaRegra } from '../regra-de-aprovacao.js';
import type { TituloParaAprovacao } from '../titulo-para-aprovacao.js';

/** RN-09: só título a pagar tem alçada; `receber` nunca casa, nem com regra de `receber`. */
export class TipoCriterio implements CriterioDaRegra {
  atende(regra: CondicoesDaRegra, titulo: TituloParaAprovacao): boolean {
    return titulo.tipo === 'pagar' && regra.tipoTitulo === titulo.tipo;
  }
}
