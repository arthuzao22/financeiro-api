import type { CategoriaDoModelo, EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import type { IndiceDoModelo } from '../indice-do-modelo.js';
import { categoriasQueViolam, type RegraDoModelo } from './regra-do-modelo.js';

/**
 * Níveis abaixo da raiz (raiz = 0) a partir dos quais a categoria é recusada. Iguala o teto do
 * gatilho `arvore_tem_ciclo` (migration 20261216131318_cadastros): ele sobe até 100 ancestrais e
 * trata `nivel >= 100` como ciclo, o que recusa a categoria a 99 níveis ou mais da raiz. Sem esta
 * regra, a cadeia funda passaria no domínio e o banco a recusaria (500).
 */
export const PROFUNDIDADE_MAXIMA_RECUSADA = 99;

/** Quantos ancestrais até a raiz; `null` se não chega a uma raiz (ciclo: outra regra aponta). */
function profundidade(categoria: CategoriaDoModelo, indice: IndiceDoModelo): number | null {
  let atual = categoria;
  for (let nivel = 0; nivel <= indice.totalDeCategorias; nivel += 1) {
    const pai = indice.paiDe(atual);
    if (pai === undefined) return nivel;
    atual = pai;
  }
  return null;
}

/** A categoria está a 99 níveis ou mais abaixo da raiz. */
export class ProfundidadeExcedidaRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo, indice: IndiceDoModelo): ProblemaDoModelo[] {
    return categoriasQueViolam('profundidade_excedida', entrada.categorias, (categoria) => {
      const nivel = profundidade(categoria, indice);
      return nivel !== null && nivel >= PROFUNDIDADE_MAXIMA_RECUSADA;
    });
  }
}
