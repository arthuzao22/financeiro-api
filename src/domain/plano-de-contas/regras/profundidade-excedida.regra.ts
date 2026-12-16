import { PROFUNDIDADE_MAXIMA_RECUSADA } from '../../arvore/profundidade-maxima.js';
import type { CategoriaDoModelo, EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import type { IndiceDoModelo } from '../indice-do-modelo.js';
import { categoriasQueViolam, type RegraDoModelo } from './regra-do-modelo.js';

/** O teto mora na árvore genérica (S3.7); reexportado para quem já o importava daqui. */
export { PROFUNDIDADE_MAXIMA_RECUSADA };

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
