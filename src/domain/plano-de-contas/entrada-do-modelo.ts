import type { FuncaoDaCategoria } from './funcao-da-categoria.js';
import type { CodigoDeNatureza } from './natureza.js';

/** Tipos da linha da DRE: `soma` recebe categorias e tem sinal; `subtotal` é calculada. */
export const TIPOS_DE_LINHA_DRE = ['soma', 'subtotal'] as const;
export type TipoDeLinhaDre = (typeof TIPOS_DE_LINHA_DRE)[number];

/** Sinal da linha `soma` na DRE. */
export const SINAIS_DE_LINHA_DRE = ['positivo', 'negativo', 'misto'] as const;
export type SinalDeLinhaDre = (typeof SINAIS_DE_LINHA_DRE)[number];

/** Linha da DRE do modelo, identificada pelo código. */
export interface LinhaDoModelo {
  readonly codigo: string;
  readonly nome: string;
  readonly ordem: number;
  readonly tipo: TipoDeLinhaDre;
  readonly sinal: SinalDeLinhaDre | null;
}

/** Categoria do modelo; pai e linha da DRE pelo código (os ids nascem ao gravar). */
export interface CategoriaDoModelo {
  readonly codigo: string;
  readonly nome: string;
  readonly paiCodigo: string | null;
  readonly natureza: CodigoDeNatureza;
  readonly analitica: boolean;
  readonly linhaDreCodigo: string | null;
  readonly funcao: FuncaoDaCategoria | null;
}

/** O modelo inteiro, como chega (PUT) ou como está gravado. */
export interface EntradaDoModelo {
  readonly linhas: readonly LinhaDoModelo[];
  readonly categorias: readonly CategoriaDoModelo[];
}

/** Códigos das regras entre itens (D44), na ordem em que os problemas aparecem. */
export const REGRAS_DE_PROBLEMA = [
  'codigo_repetido',
  'ordem_repetida',
  'pai_inexistente',
  'pai_analitico',
  'natureza_diferente_do_pai',
  'ciclo',
  'profundidade_excedida',
  'linha_inexistente',
  'linha_nao_soma',
  'linha_dre_obrigatoria',
  'linha_dre_proibida',
  'linha_soma_ausente',
  'funcao_repetida',
  'funcao_em_sintetica',
  'funcao_natureza_incompativel',
  'funcao_ausente',
] as const;
export type RegraDeProblema = (typeof REGRAS_DE_PROBLEMA)[number];

/**
 * Uma regra violada e o código do item (linha ou categoria) que a viola. Em `funcao_ausente`, o
 * código é o nome da função que falta; em `linha_soma_ausente` (regra do modelo inteiro), `null`.
 */
export interface ProblemaDoModelo {
  readonly regra: RegraDeProblema;
  readonly codigo: string | null;
}
