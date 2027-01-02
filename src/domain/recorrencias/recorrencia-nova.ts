import { ErroRegra } from '../../shared/errors/index.js';
import { Rateio, type LinhaPorPercentual } from '../titulos/rateio.js';
import { MESES_NO_ANO } from '../valores/calendario.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import { conferirEncargos, type EncargosPedidos } from './encargos-da-recorrencia.js';
import { type CamposDaRecorrencia, GeradorDeDatas } from './gerador-de-datas.js';

/** D116 (c). */
export const MAXIMO_DE_ANTECEDENCIA = 90;

/** D117 (b): o início vai de hoje até 5 anos à frente, inclusive. */
const ANOS_ATE_O_INICIO = 5;

export interface PedidoDeRecorrencia extends CamposDaRecorrencia {
  readonly valor: Dinheiro;
  readonly rateio: readonly LinhaPorPercentual[];
  readonly encargos: EncargosPedidos | null;
  /** Quantos dias antes do vencimento o título é gerado. */
  readonly antecedenciaDias: number;
}

function recusar(motivo: string): never {
  throw new ErroRegra('recorrencia_invalida', { motivo });
}

function exigirInicioNaJanela(inicio: DataDeNegocio, hoje: DataDeNegocio): void {
  if (inicio.menorQue(hoje)) recusar('inicio_no_passado');
  if (inicio.maiorQue(hoje.somarMeses(ANOS_ATE_O_INICIO * MESES_NO_ANO))) recusar('inicio_distante');
}

/** D117 (h): com o prazo acabando antes da geração, o desconto não valeria em título nenhum. */
function exigirDescontoAproveitavel({ encargos, antecedenciaDias }: PedidoDeRecorrencia): void {
  const dias = encargos?.descontoDias ?? 0;
  if (dias > antecedenciaDias) {
    throw new ErroRegra('encargos_invalidos', { motivo: 'desconto_antes_da_geracao' });
  }
}

/**
 * Confere a recorrência nova, sem banco, nesta ordem: início, datas, rateio e encargos. Recusas (422):
 * `recorrencia_invalida` e `encargos_invalidos`, com `detalhes.motivo`, e `rateio_*`.
 */
export function conferirRecorrenciaNova(pedido: PedidoDeRecorrencia, hoje: DataDeNegocio): void {
  const { inicio, valor, rateio, encargos } = pedido;
  exigirInicioNaJanela(inicio, hoje);
  GeradorDeDatas.criar(pedido);
  Rateio.porPercentual(valor, rateio);
  conferirEncargos(encargos, { valor, vencimento: inicio });
  exigirDescontoAproveitavel(pedido);
}
