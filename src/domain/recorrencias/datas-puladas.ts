import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { type CamposDaRecorrencia, GeradorDeDatas } from './gerador-de-datas.js';

/** Quantas datas puladas a resposta e a auditoria listam, da mais antiga à mais nova. */
export const MAXIMO_DE_PULADAS = 100;

export interface DatasPuladas {
  /** Até 100. */
  readonly primeiras: readonly DataDeNegocio[];
  readonly haMais: boolean;
  readonly total: number;
  /** Nula se nada foi pulado. */
  readonly ultima: DataDeNegocio | null;
}

interface RecorrenciaMarcada extends CamposDaRecorrencia {
  readonly proximaData: DataDeNegocio | null;
}

/** As datas da marcada, inclusive, a `ate`, exclusive, sem passar da data final; sem `ate`, nenhuma (D117 g, D121 c, f). */
export function datasPuladas(recorrencia: RecorrenciaMarcada, ate: DataDeNegocio | null): DatasPuladas {
  const { proximaData: desde } = recorrencia;
  if (desde === null || ate === null) return { primeiras: [], haMais: false, total: 0, ultima: null };
  const periodo = GeradorDeDatas.criar(recorrencia).entre({ desde, ate }, MAXIMO_DE_PULADAS);
  return { ...periodo, haMais: periodo.total > MAXIMO_DE_PULADAS };
}
