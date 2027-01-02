import { ErroRegra } from '../../shared/errors/index.js';
import { type LinhaPorPercentual, Rateio } from '../titulos/rateio.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import { conferirEncargos, type EncargosDaRecorrencia, encargosDoPedido } from './encargos-da-recorrencia.js';
import { recusarRecorrencia } from './recorrencia-nova.js';
import type { ValorComVigencia } from './valor-vigente.js';

/** Por recorrência, contando os que já passaram (D118 f). */
export const MAXIMO_DE_VALORES = 120;

/** Onde o valor vai ser usado. */
export interface UsoDoValor {
  readonly rateio: readonly LinhaPorPercentual[];
  readonly encargos: EncargosDaRecorrencia;
  readonly proximaData: DataDeNegocio;
}

/** O rateio dá ao menos 1 centavo por linha, e o desconto é menor que o valor (D118 d). */
export function conferirValor(valor: Dinheiro, { rateio, encargos, proximaData }: UsoDoValor): void {
  Rateio.porPercentual(valor, rateio);
  conferirEncargos(encargosDoPedido(encargos), { valor, vencimento: proximaData });
}

export function exigirVagaParaValor(historico: readonly ValorComVigencia[]): void {
  if (historico.length < MAXIMO_DE_VALORES) return;
  throw new ErroRegra('recorrencia_limite_de_valores', { limite: MAXIMO_DE_VALORES });
}

export interface RecorrenciaDoValor {
  readonly inicio: DataDeNegocio;
  readonly fim: DataDeNegocio | null;
  readonly valores: readonly ValorComVigencia[];
}

/** D118 (f): do início ao término, um valor por data, até o limite. */
export function exigirVigenciaLivre(vigenteDesde: DataDeNegocio, recorrencia: RecorrenciaDoValor): void {
  const { inicio, fim, valores } = recorrencia;
  if (vigenteDesde.menorQue(inicio)) recusarRecorrencia('vigencia_antes_do_inicio');
  if (fim !== null && vigenteDesde.maiorQue(fim)) recusarRecorrencia('vigencia_depois_do_fim');
  if (valores.some((valor) => valor.vigenteDesde.igual(vigenteDesde))) {
    throw new ErroRegra('recorrencia_vigencia_repetida');
  }
  exigirVagaParaValor(valores);
}

/** A data em que o valor desta vigência deixa de valer; nula = vale até o fim da recorrência. */
export function vigenciaSeguinte(
  vigenteDesde: DataDeNegocio,
  historico: readonly ValorComVigencia[],
): DataDeNegocio | null {
  const posteriores = historico
    .map((valor) => valor.vigenteDesde)
    .filter((data) => data.maiorQue(vigenteDesde));
  const [primeira, ...resto] = posteriores;
  if (primeira === undefined) return null;
  return resto.reduce((menor, data) => (data.menorQue(menor) ? data : menor), primeira);
}
