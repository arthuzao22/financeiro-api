import { ErroConflito, ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { type CamposDaRecorrencia, GeradorDeDatas } from './gerador-de-datas.js';
import type { StatusDaRecorrencia } from './recorrencia.maquina.js';

/** O job achou um título parecido e espera a pessoa confirmar ou pular (RN-07b, D115 b). */
export const BLOQUEIO_POR_DUPLICIDADE = 'possivel_duplicidade';

/** A recorrência como gravada. */
export interface RecorrenciaComProximaData extends CamposDaRecorrencia {
  readonly status: StatusDaRecorrencia;
  /** Nula só na cancelada e na encerrada. */
  readonly proximaData: DataDeNegocio | null;
  readonly ocorrenciasGeradas: number;
  readonly bloqueio: { readonly codigo: string } | null;
}

/**
 * D119 (c): a primeira data válida a partir do maior entre hoje e a marcada; nula se não sobra nenhuma, ou se
 * não está pausada.
 */
export function proximaDataAoRetomar(
  recorrencia: RecorrenciaComProximaData,
  hoje: DataDeNegocio,
): DataDeNegocio | null {
  const { status, proximaData: marcada, ocorrenciasGeradas } = recorrencia;
  if (status !== 'pausada' || marcada === null) return null;
  const desde = marcada.menorQue(hoje) ? hoje : marcada;
  return GeradorDeDatas.criar(recorrencia).aPartirDe(desde, ocorrenciasGeradas);
}

/** D119 (g): na pausada, a de quando ela retomaria hoje; nula se não há próximo título. */
export const dataDoProximoTitulo = (
  recorrencia: RecorrenciaComProximaData,
  hoje: DataDeNegocio,
): DataDeNegocio | null =>
  recorrencia.status === 'pausada' ? proximaDataAoRetomar(recorrencia, hoje) : recorrencia.proximaData;

export interface PeriodoPulado {
  /** A data de onde a recorrência segue, exclusiva. */
  readonly ate: DataDeNegocio;
  /** Para de contar aqui: uma pausa longa tem datas demais. */
  readonly quantas: number;
}

/** As datas da marcada, inclusive, até a nova, da mais antiga à mais nova (D117 g). */
export function datasPuladas(
  recorrencia: RecorrenciaComProximaData,
  { ate, quantas }: PeriodoPulado,
): DataDeNegocio[] {
  const gerador = GeradorDeDatas.criar(recorrencia);
  const puladas: DataDeNegocio[] = [];
  let data = recorrencia.proximaData;
  while (data?.menorQue(ate) === true && puladas.length < quantas) {
    puladas.push(data);
    data = gerador.depoisDe(data, recorrencia.ocorrenciasGeradas);
  }
  return puladas;
}

/** A pessoa diz a data sobre a qual decide: se a próxima já é outra, nada muda (409; D119 e, f). */
function exigirProximaData({ proximaData }: RecorrenciaComProximaData, data: DataDeNegocio): void {
  if (proximaData?.igual(data) === true) return;
  throw new ErroConflito('recorrencia_data_divergente', { proximaData: proximaData?.paraTexto() ?? null });
}

/** D119 (e): a seguinte à pulada, sem gastar a quantidade; nula se era a última. Recusas: status e data. */
export function proximaDataAoPular(
  recorrencia: RecorrenciaComProximaData,
  data: DataDeNegocio,
): DataDeNegocio | null {
  const { status, ocorrenciasGeradas } = recorrencia;
  if (status !== 'ativa') throw new ErroRegra('recorrencia_nao_ativa', { status });
  exigirProximaData(recorrencia, data);
  return GeradorDeDatas.criar(recorrencia).depoisDe(data, ocorrenciasGeradas);
}

/** O banco só guarda bloqueio na ativa. */
export const esperaConfirmacao = ({ bloqueio }: Pick<RecorrenciaComProximaData, 'bloqueio'>): boolean =>
  bloqueio?.codigo === BLOQUEIO_POR_DUPLICIDADE;

/** D119 (f): só a próxima data, bloqueada por possível duplicidade. */
export function exigirConfirmavel(recorrencia: RecorrenciaComProximaData, data: DataDeNegocio): void {
  if (!esperaConfirmacao(recorrencia)) throw new ErroRegra('recorrencia_sem_duplicidade_a_confirmar');
  exigirProximaData(recorrencia, data);
}
