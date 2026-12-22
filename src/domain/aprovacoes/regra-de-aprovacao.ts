import type { TipoDoTitulo } from '../titulos/titulo.maquina.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import { montarNiveis } from './montar-niveis.js';
import type { DadosDoNivel, Nivel } from './nivel.js';
import { regraInvalida } from './regra-invalida.js';

/** Quando a regra se aplica. Condições diferentes combinam com E; os ids de uma lista, com OU. */
export interface CondicoesDaRegra {
  readonly id: string;
  readonly nome: string;
  /** Número maior = prioridade maior. */
  readonly prioridade: number;
  readonly ativo: boolean;
  readonly tipoTitulo: TipoDoTitulo;
  /** Limites inclusivos sobre o total do título; `null` = sem limite. */
  readonly valorMinimo: Dinheiro | null;
  readonly valorMaximo: Dinheiro | null;
  /** Vazio = qualquer. O id de um pai cobre as descendentes. */
  readonly categoriaIds: readonly string[];
  readonly centroDeCustoIds: readonly string[];
}

export interface DadosDaRegra extends CondicoesDaRegra {
  readonly niveis: readonly DadosDoNivel[];
}

export interface RegraDeAprovacao extends CondicoesDaRegra {
  /** Em ordem crescente, 1..n. */
  readonly niveis: readonly Nivel[];
}

/** Monta a regra válida (RN-09); recusa com 422 `regra_de_aprovacao_invalida` + `detalhes.motivo`. */
export function montarRegra(dados: DadosDaRegra): RegraDeAprovacao {
  const { valorMinimo, valorMaximo } = dados;
  if (valorMinimo !== null && valorMaximo !== null && valorMinimo.maiorQue(valorMaximo)) {
    throw regraInvalida('valor_minimo_maior_que_maximo');
  }
  return {
    ...dados,
    categoriaIds: [...dados.categoriaIds],
    centroDeCustoIds: [...dados.centroDeCustoIds],
    niveis: montarNiveis(dados.niveis),
  };
}
