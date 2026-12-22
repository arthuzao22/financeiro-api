import type { CondicoesDaRegra } from './regra-de-aprovacao.js';
import type { TituloParaAprovacao } from './titulo-para-aprovacao.js';

/** Uma condição da regra de aprovação. A regra se aplica quando todas são atendidas. */
export interface CriterioDaRegra {
  atende(regra: CondicoesDaRegra, titulo: TituloParaAprovacao): boolean;
}
