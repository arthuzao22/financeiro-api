import { ErroConflito, ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { type CamposDaRecorrencia, GeradorDeDatas } from './gerador-de-datas.js';
import type { StatusDaRecorrencia } from './recorrencia.maquina.js';

/** O job achou um título parecido e espera a pessoa confirmar ou pular (RN-07b, D115 b). */
export const BLOQUEIO_POR_DUPLICIDADE = 'possivel_duplicidade';

/** A próxima data venceu há tempo demais, e a pessoa escolhe entre gerar e pular as atrasadas (D121). */
export const BLOQUEIO_POR_ATRASO = 'atraso_a_conferir';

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

/** D121 (c): a primeira data válida de hoje em diante; nula se não sobra nenhuma. Outro bloqueio → 422. */
export function proximaDataAoPularAtrasadas(
  recorrencia: RecorrenciaComProximaData,
  hoje: DataDeNegocio,
): DataDeNegocio | null {
  exigirAtrasoAConferir(recorrencia);
  return GeradorDeDatas.criar(recorrencia).aPartirDe(hoje, recorrencia.ocorrenciasGeradas);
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

type ComBloqueio = Pick<RecorrenciaComProximaData, 'bloqueio'>;

/** O banco só guarda bloqueio na ativa. */
export const esperaConfirmacao = ({ bloqueio }: ComBloqueio): boolean =>
  bloqueio?.codigo === BLOQUEIO_POR_DUPLICIDADE;

export const temAtrasoAConferir = ({ bloqueio }: ComBloqueio): boolean =>
  bloqueio?.codigo === BLOQUEIO_POR_ATRASO;

/** D121 (b, c): gerar e pular as atrasadas, só com esse bloqueio. */
export function exigirAtrasoAConferir(recorrencia: ComBloqueio): void {
  if (!temAtrasoAConferir(recorrencia)) throw new ErroRegra('recorrencia_sem_atraso_a_conferir');
}

/** D119 (f): só a próxima data, bloqueada por possível duplicidade. */
export function exigirConfirmavel(recorrencia: RecorrenciaComProximaData, data: DataDeNegocio): void {
  if (!esperaConfirmacao(recorrencia)) throw new ErroRegra('recorrencia_sem_duplicidade_a_confirmar');
  exigirProximaData(recorrencia, data);
}
