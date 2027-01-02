import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import {
  camposAlterados,
  camposAtuais,
  type CampoEditavel,
  type CamposEditaveis,
  camposFinais,
  type PedidoDeEdicaoDaRecorrencia,
  type RecorrenciaEmEdicao,
} from './campos-da-edicao.js';
import { type DatasPuladas, datasPuladas } from './datas-puladas.js';
import { GeradorDeDatas } from './gerador-de-datas.js';
import { exigirDescontoAproveitavel, exigirInicioNaJanela, recusarRecorrencia } from './recorrencia-nova.js';
import { valorDiminuiu } from './justificativa-da-recorrencia.js';
import { valoresAUsar, type ValorComVigencia, valorVigente } from './valor-vigente.js';
import { conferirValor, exigirVagaParaValor } from './valores-da-recorrencia.js';

/** As datas já usadas dependem destes (D117 e). */
const PRESOS_AOS_TITULOS: ReadonlySet<CampoEditavel> = new Set([
  'frequencia',
  'intervalo',
  'diaDeReferencia',
  'inicio',
]);
const DAS_DATAS: ReadonlySet<CampoEditavel> = new Set([...PRESOS_AOS_TITULOS, 'fim', 'ocorrenciasMax']);
/** D116 (d); o valor também é, e muda por rota própria. */
const SENSIVEIS: ReadonlySet<CampoEditavel> = new Set([...DAS_DATAS, 'pessoaId', 'rateio', 'encargos']);

/** O que gravar. */
export interface PlanoDaEdicaoDaRecorrencia {
  readonly campos: CamposEditaveis;
  readonly alterados: readonly CampoEditavel[];
  readonly proximaData: DataDeNegocio;
  /** O primeiro valor passando a valer desde o início novo, mais cedo que ele (D118 c). */
  readonly valorDoInicio: ValorComVigencia | null;
  /** Quem edita fica impedido de aprovar os títulos gerados depois (RN-08, D116 e). */
  readonly sensivel: boolean;
  /** O job tenta de novo (D118 e). */
  readonly limpaBloqueio: boolean;
  /** A receber, a próxima data volta para quando valia menos (D118 g). */
  readonly voltaAValorMenor: boolean;
  /** As datas já vencidas que a próxima data nova deixa para trás (D121 f). */
  readonly puladas: DatasPuladas;
}

const algumDe = (alterados: readonly CampoEditavel[], conjunto: ReadonlySet<CampoEditavel>): boolean =>
  alterados.some((campo) => conjunto.has(campo));

function exigirDatasLivres(geradas: number, alterados: readonly CampoEditavel[]): void {
  const campos = alterados.filter((campo) => PRESOS_AOS_TITULOS.has(campo));
  if (geradas > 0 && campos.length > 0) throw new ErroRegra('recorrencia_com_titulos', { campos });
}

/** A data marcada; só a recorrência cancelada ou encerrada, que não se edita, fica sem ela. */
export function proximaDataMarcada({ proximaData }: Pick<RecorrenciaEmEdicao, 'proximaData'>): DataDeNegocio {
  if (proximaData === null) throw new Error('Recorrência ativa ou pausada sem próxima data.');
  return proximaData;
}

/** D118 (b): o início novo leva a data para ele; o resto parte da que estava marcada. */
function proximaDataApos(
  atual: RecorrenciaEmEdicao,
  campos: CamposEditaveis,
  alterados: readonly CampoEditavel[],
): DataDeNegocio {
  const marcada = proximaDataMarcada(atual);
  if (!algumDe(alterados, DAS_DATAS)) return marcada;
  const desde = alterados.includes('inicio') ? campos.inicio : marcada;
  const proxima = GeradorDeDatas.criar(campos).aPartirDe(desde, atual.ocorrenciasGeradas);
  return proxima ?? recusarRecorrencia('termino_sem_proxima_data');
}

/** Nas datas de antes da edição; as de hoje em diante ainda não venceram. */
const vencidasPuladas = (
  atual: RecorrenciaEmEdicao,
  proximaData: DataDeNegocio,
  hoje: DataDeNegocio,
): DatasPuladas => datasPuladas(atual, proximaData.menorQue(hoje) ? proximaData : hoje);

function valorParaOInicio(
  valores: readonly ValorComVigencia[],
  inicio: DataDeNegocio,
): ValorComVigencia | null {
  const [primeiro] = valores;
  if (primeiro === undefined) throw new Error('Recorrência sem nenhum valor.');
  if (!inicio.menorQue(primeiro.vigenteDesde)) return null;
  exigirVagaParaValor(valores);
  return { valor: primeiro.valor, vigenteDesde: inicio };
}

/** O valor menor já estava no histórico, mas não seria mais usado: voltar a data é reduzir (D96). */
function voltouAValorMenor(
  atual: RecorrenciaEmEdicao,
  valores: readonly ValorComVigencia[],
  proximaData: DataDeNegocio,
): boolean {
  const marcada = proximaDataMarcada(atual);
  if (!proximaData.menorQue(marcada)) return false;
  return valorDiminuiu(atual.tipo, valorVigente(valores, marcada), valorVigente(valores, proximaData));
}

/** O que, a receber, pede justificativa por causa da próxima data nova. */
const oQueDeixaDeCobrar = (
  atual: RecorrenciaEmEdicao,
  { valores, proximaData }: Pick<RecorrenciaEmEdicao, 'valores'> & { readonly proximaData: DataDeNegocio },
  hoje: DataDeNegocio,
): Pick<PlanoDaEdicaoDaRecorrencia, 'voltaAValorMenor' | 'puladas'> => ({
  voltaAValorMenor: voltouAValorMenor(atual, valores, proximaData),
  puladas: vencidasPuladas(atual, proximaData, hoje),
});

/**
 * Planeja o PATCH da recorrência, sem banco; nulo se nada muda de fato. Recusas (422), nesta ordem:
 * `recorrencia_com_titulos`; início e datas (`recorrencia_invalida`); `recorrencia_limite_de_valores`; rateio e
 * encargos em todo valor ainda a usar (`rateio_*`, `encargos_invalidos`).
 */
export function planejarEdicaoDaRecorrencia(
  atual: RecorrenciaEmEdicao,
  pedido: PedidoDeEdicaoDaRecorrencia,
  hoje: DataDeNegocio,
): PlanoDaEdicaoDaRecorrencia | null {
  const antes = camposAtuais(atual);
  const campos = camposFinais(antes, pedido);
  const alterados = camposAlterados(antes, campos);
  if (alterados.length === 0) return null;
  exigirDatasLivres(atual.ocorrenciasGeradas, alterados);
  if (alterados.includes('inicio')) exigirInicioNaJanela(campos.inicio, hoje);
  const proximaData = proximaDataApos(atual, campos, alterados);
  const valorDoInicio = valorParaOInicio(atual.valores, campos.inicio);
  const valores = valorDoInicio === null ? atual.valores : [valorDoInicio, ...atual.valores];
  const uso = { ...campos, proximaData };
  for (const { valor } of valoresAUsar(valores, proximaData)) conferirValor(valor, uso);
  exigirDescontoAproveitavel(campos.encargos.descontoDias, campos.antecedenciaDias);
  const sensivel = algumDe(alterados, SENSIVEIS);
  const limpaBloqueio = sensivel || alterados.includes('contaPrevistaId');
  const aCobrar = oQueDeixaDeCobrar(atual, { valores, proximaData }, hoje);
  return { campos, alterados, proximaData, valorDoInicio, sensivel, limpaBloqueio, ...aCobrar };
}
