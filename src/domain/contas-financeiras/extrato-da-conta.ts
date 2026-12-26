import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import { Periodo } from '../valores/periodo.js';
import { somarValores } from '../valores/somar-valores.js';

/** Teto do período pedido, com o primeiro e o último dia (D85 h). */
export const MAXIMO_DE_DIAS_DO_EXTRATO = 366;

/** O que andou na conta num dia. Estornada e estorno contam, cada um na sua data (D85 d). */
export interface MovimentoDoDia {
  readonly data: DataDeNegocio;
  readonly entradas: Dinheiro;
  readonly saidas: Dinheiro;
  readonly quantidade: number;
}

export interface DiaDoExtrato extends MovimentoDoDia {
  /** No fim do dia. */
  readonly saldo: Dinheiro;
}

export interface ExtratoDaConta {
  readonly saldoAnterior: Dinheiro;
  readonly entradas: Dinheiro;
  readonly saidas: Dinheiro;
  readonly saldoFinal: Dinheiro;
  readonly dias: readonly DiaDoExtrato[];
}

export const cabeNoExtrato = (inicio: DataDeNegocio, fim: DataDeNegocio): boolean =>
  inicio.diasAte(fim) < MAXIMO_DE_DIAS_DO_EXTRATO;

/**
 * O período que o extrato mostra (D85 h): antes do corte a conta não tem saldo, então ele começa no corte.
 * Fim antes do corte → 422 `extrato_antes_do_corte`.
 */
export function periodoDoExtrato(pedido: Periodo, corte: DataDeNegocio): Periodo {
  if (pedido.fim.menorQue(corte)) {
    throw new ErroRegra('extrato_antes_do_corte', { dataSaldoInicial: corte.paraTexto() });
  }
  return Periodo.criar(pedido.inicio.menorQue(corte) ? corte : pedido.inicio, pedido.fim);
}

/**
 * O saldo no fim de cada dia, a partir do saldo na abertura do primeiro (D85 e). `movimentos` em ordem
 * crescente de data; o dia sem movimento não vem, e vale o saldo do anterior (D85 g).
 */
export function extratoDaConta(
  saldoAnterior: Dinheiro,
  movimentos: readonly MovimentoDoDia[],
): ExtratoDaConta {
  const dias: DiaDoExtrato[] = [];
  let saldo = saldoAnterior;
  for (const movimento of movimentos) {
    saldo = saldo.somar(movimento.entradas).subtrair(movimento.saidas);
    dias.push({ ...movimento, saldo });
  }
  return {
    saldoAnterior,
    entradas: somarValores(movimentos.map(({ entradas }) => entradas)),
    saidas: somarValores(movimentos.map(({ saidas }) => saidas)),
    saldoFinal: saldo,
    dias,
  };
}
