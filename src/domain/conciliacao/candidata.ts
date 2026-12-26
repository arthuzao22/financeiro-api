import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import type { Documento } from '../valores/documento.js';

/** Linha do extrato ainda sem conciliação. O valor tem sinal: negativo é saída. */
export interface LinhaPendente {
  readonly id: string;
  readonly data: DataDeNegocio;
  readonly valor: Dinheiro;
  readonly descricao: string;
}

export interface PessoaDaCandidata {
  readonly nome: string;
  readonly documento: Documento | null;
}

/** Ordem em que aparecem: a parcela vem depois das movimentações, para não pagar duas vezes. */
export const GRUPOS = ['movimentacao', 'movimentacao_estornada', 'parcela'] as const;
export type GrupoDaCandidata = (typeof GRUPOS)[number];

/** O que pode corresponder a uma linha do extrato. */
export interface Candidata {
  readonly id: string;
  readonly origem: 'movimentacao' | 'parcela';
  readonly grupo: GrupoDaCandidata;
  /** Vale a mais próxima da linha. A primeira é a que ordena os empates. */
  readonly datas: readonly [DataDeNegocio, ...DataDeNegocio[]];
  readonly pessoa: PessoaDaCandidata | null;
  /** Falso: só se liga à mão. */
  readonly sugerivel: boolean;
  /** Falso: por mais pontos que tenha, a pessoa confere uma a uma. */
  readonly aceitaAlta: boolean;
  /** Com sinal, se o dinheiro andou nesta data; basta um deles ser o da linha. */
  valoresEm(data: DataDeNegocio): readonly Dinheiro[];
}
