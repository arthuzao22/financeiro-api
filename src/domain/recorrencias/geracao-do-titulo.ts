import type { PedidoDeTituloNovo } from '../titulos/titulo-novo.js';
import type { TipoDoTitulo } from '../titulos/titulo.maquina.js';
import type { LinhaPorPercentual } from '../titulos/rateio.js';
import type { Competencia } from '../valores/competencia.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { type CompetenciaDaRecorrencia, competenciaDoTitulo } from './competencia-da-recorrencia.js';
import { esperaConfirmacao, type RecorrenciaComProximaData } from './decisao-da-proxima-data.js';
import {
  type EncargosDaRecorrencia,
  encargosDoPedido,
  encargosNoVencimento,
} from './encargos-da-recorrencia.js';
import { GeradorDeDatas } from './gerador-de-datas.js';
import { type ValorComVigencia, valorVigente } from './valor-vigente.js';

export interface RecorrenciaAGerar extends RecorrenciaComProximaData {
  readonly antecedenciaDias: number;
}

/** O que a recorrência copia para cada título. */
export interface ModeloDoTitulo {
  readonly tipo: TipoDoTitulo;
  readonly pessoa: { readonly id: string };
  readonly descricao: string;
  readonly contaPrevistaId: string | null;
  readonly competencia: CompetenciaDaRecorrencia;
  readonly encargos: EncargosDaRecorrencia;
  readonly rateio: readonly LinhaPorPercentual[];
  readonly valores: readonly ValorComVigencia[];
}

/** O título de uma data, ainda sem conferir nada. */
export interface TituloDaData extends PedidoDeTituloNovo {
  readonly tipo: TipoDoTitulo;
  readonly pessoaId: string;
  readonly descricao: string;
  readonly competencia: Competencia;
  readonly contaPrevistaId: string | null;
}

/**
 * D120 (a, b, e): a próxima data, se já dá para gerar, mesmo atrasada; nula antes do prazo, fora da ativa ou
 * esperando a pessoa decidir a duplicidade. Os outros bloqueios não impedem de tentar.
 */
export function dataAGerar(recorrencia: RecorrenciaAGerar, hoje: DataDeNegocio): DataDeNegocio | null {
  const { status, proximaData, antecedenciaDias } = recorrencia;
  if (status !== 'ativa' || proximaData === null || esperaConfirmacao(recorrencia)) return null;
  return proximaData.somarDias(-antecedenciaDias).maiorQue(hoje) ? null : proximaData;
}

/** Vale pedir a geração na hora (D117 i): com bloqueio, quem tenta de novo é o job. */
export const geraAgora = (recorrencia: RecorrenciaAGerar, hoje: DataDeNegocio): boolean =>
  recorrencia.bloqueio === null && dataAGerar(recorrencia, hoje) !== null;

/** A que vem depois de gerar `data`, que passa a contar; nula se era a última. Data que não é dela é defeito. */
export function proximaDataAposGerar(
  recorrencia: RecorrenciaComProximaData,
  data: DataDeNegocio,
): DataDeNegocio | null {
  const { ocorrenciasGeradas } = recorrencia;
  const gerador = GeradorDeDatas.criar(recorrencia);
  if (gerador.aPartirDe(data, ocorrenciasGeradas)?.igual(data) !== true) {
    throw new Error('A próxima data não é uma das datas da recorrência.');
  }
  return gerador.depoisDe(data, ocorrenciasGeradas + 1);
}

/** D120 (c): uma parcela na data, com o valor vigente nela. */
export function tituloDaData(modelo: ModeloDoTitulo, data: DataDeNegocio): TituloDaData {
  const valor = valorVigente(modelo.valores, data);
  return {
    tipo: modelo.tipo,
    pessoaId: modelo.pessoa.id,
    descricao: modelo.descricao,
    competencia: competenciaDoTitulo(modelo.competencia, data),
    contaPrevistaId: modelo.contaPrevistaId,
    parcelamento: { modo: 'manual', parcelas: [{ valor, vencimento: data }] },
    rateio: {
      modo: 'percentual',
      linhas: modelo.rateio.map(({ categoriaId, centroDeCustoId, percentual }) => ({
        categoriaId,
        centroDeCustoId,
        percentual,
      })),
    },
    encargos: encargosNoVencimento(encargosDoPedido(modelo.encargos), data),
  };
}
