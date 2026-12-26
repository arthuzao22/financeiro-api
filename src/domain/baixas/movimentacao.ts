import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';

/** Para onde o dinheiro anda na conta: o valor é sempre positivo (`docs/02` §4). */
export const SENTIDOS = ['entrada', 'saida'] as const;
export type Sentido = (typeof SENTIDOS)[number];

export const TIPOS_DE_MOVIMENTACAO = [
  'pagamento',
  'recebimento',
  'transferencia',
  'intragrupo',
  'tarifa',
  'rendimento',
  'ajuste_saldo',
  'estorno',
] as const;
export type TipoDeMovimentacao = (typeof TIPOS_DE_MOVIMENTACAO)[number];

/** Quem lançou a linha no livro. */
export const ORIGENS_DA_MOVIMENTACAO = ['manual', 'conciliacao', 'provedor', 'recorrencia'] as const;
export type OrigemDaMovimentacao = (typeof ORIGENS_DA_MOVIMENTACAO)[number];

/** Uma linha do livro: dinheiro que entrou ou saiu de uma conta (RN-01, RN-04). */
export interface Movimentacao {
  readonly contaId: string;
  readonly tipo: TipoDeMovimentacao;
  readonly sentido: Sentido;
  readonly valor: Dinheiro;
  readonly dataEfetiva: DataDeNegocio;
}

const INVERSO: Readonly<Record<Sentido, Sentido>> = { entrada: 'saida', saida: 'entrada' };

export const sentidoInverso = (sentido: Sentido): Sentido => INVERSO[sentido];
