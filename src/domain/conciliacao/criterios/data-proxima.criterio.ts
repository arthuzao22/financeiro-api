import type { DataDeNegocio } from '../../valores/data-de-negocio.js';
import type { Candidata } from '../candidata.js';
import { PONTOS_DA_DATA } from '../pesos-da-conciliacao.js';

/** Dias corridos entre as datas. Com janela de 3: 30, 22, 15 e 7 pontos; fora dela não é sugerida. */
export class DataProximaCriterio {
  constructor(private readonly janelaEmDias: number) {}

  /** Nulo: fora da janela. */
  pontuar(daLinha: DataDeNegocio, { datas }: Candidata): number | null {
    const dias = Math.min(...datas.map((data) => Math.abs(daLinha.diasAte(data))));
    if (dias > this.janelaEmDias) return null;
    const faixas = this.janelaEmDias + 1;
    return Math.floor((PONTOS_DA_DATA * (faixas - dias)) / faixas);
  }
}
