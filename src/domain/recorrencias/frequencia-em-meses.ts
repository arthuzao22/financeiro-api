import { MESES_NO_ANO } from '../valores/calendario.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Frequencia } from './frequencia.js';

const mesesDe = ({ ano, mes }: DataDeNegocio): number => ano * MESES_NO_ANO + mes;

/**
 * A cada N meses, no dia de referência. Em mês curto, no último dia dele; no mês seguinte volta ao de
 * referência (31/01, 28/02, 31/03). A anual são 12: 29/02 vence em 28/02 fora do ano bissexto.
 */
export class FrequenciaEmMeses implements Frequencia {
  constructor(
    private readonly meses: number,
    private readonly diaDeReferencia: number,
  ) {}

  dataDe(inicio: DataDeNegocio, indice: number): DataDeNegocio {
    return inicio.somarMeses(indice * this.meses).noDia(this.diaDeReferencia);
  }

  indicePerto(inicio: DataDeNegocio, data: DataDeNegocio): number {
    return Math.floor((mesesDe(data) - mesesDe(inicio)) / this.meses);
  }
}
