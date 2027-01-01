import type { DataDeNegocio } from '../valores/data-de-negocio.js';

/** De quanto em quanto tempo a recorrência vence. Conta sempre a partir da 1ª data, e nunca da anterior. */
export interface Frequencia {
  /** A data de índice `indice` (0 = `inicio`). */
  dataDe(inicio: DataDeNegocio, indice: number): DataDeNegocio;
  /** O índice da última data até `data`, ou o da primeira depois dela. `data` nunca antes do `inicio`. */
  indicePerto(inicio: DataDeNegocio, data: DataDeNegocio): number;
}
