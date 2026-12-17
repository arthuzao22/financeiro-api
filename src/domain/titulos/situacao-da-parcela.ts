import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import type { StatusDaParcela } from './parcela.maquina.js';

/** Status da parcela que ainda devem (a "vencida" é calculada sobre eles). */
const EM_ABERTO: readonly StatusDaParcela[] = ['aberta', 'parcial'];

/** Situação pelo principal baixado (RN-13). */
export type SituacaoDoPrincipal = Exclude<StatusDaParcela, 'cancelada'>;

export interface PrincipalDaParcela {
  readonly valorBaixado: Dinheiro;
  readonly valor: Dinheiro;
}

/**
 * RN-13 (D50 e): principal baixado 0 → `aberta`; menor que o valor → `parcial`; igual → `liquidada`.
 * Acima do valor ou negativo é erro de programação (a regra de saldo barra antes): `Error`, 500.
 */
export function situacaoApos(principal: PrincipalDaParcela): SituacaoDoPrincipal {
  const { valorBaixado, valor } = principal;
  if (valorBaixado.ehNegativo() || valorBaixado.maiorQue(valor)) {
    throw new Error('situacaoApos: principal baixado fora de 0..valor.');
  }
  if (valorBaixado.ehZero()) return 'aberta';
  return valorBaixado.igual(valor) ? 'liquidada' : 'parcial';
}

export interface ParcelaParaVencimento {
  readonly status: StatusDaParcela;
  readonly vencimento: DataDeNegocio;
}

/** "Vencida" não é estado (`docs/02` §8): status aberta ou parcial e vencimento antes de hoje. */
export function estaVencida(parcela: ParcelaParaVencimento, hoje: DataDeNegocio): boolean {
  return EM_ABERTO.includes(parcela.status) && parcela.vencimento.menorQue(hoje);
}
