import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Frequencia } from './frequencia.js';

/** A cada N dias corridos, sem ajuste de fim de semana. A semanal são 7. */
export class FrequenciaEmDias implements Frequencia {
  constructor(private readonly dias: number) {}

  dataDe(inicio: DataDeNegocio, indice: number): DataDeNegocio {
    return inicio.somarDias(indice * this.dias);
  }

  indicePerto(inicio: DataDeNegocio, data: DataDeNegocio): number {
    return Math.floor(inicio.diasAte(data) / this.dias);
  }
}
