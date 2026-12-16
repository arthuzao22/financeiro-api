import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import { PROFUNDIDADE_MAXIMA_RECUSADA } from '../../regras/profundidade-excedida.regra.js';
import type { ContextoDaCategoria, RegraDaCategoria } from '../regra-da-categoria.js';

/**
 * A categoria ou a descendente mais funda dela ficaria a `PROFUNDIDADE_MAXIMA_RECUSADA` níveis ou
 * mais abaixo da raiz (raiz = 0), o teto do gatilho `arvore_tem_ciclo`.
 */
export class ProfundidadeExcedidaRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria, contexto: ContextoDaCategoria): string | null {
    const { arvore } = contexto;
    const nivel = arvore.nivelDe(proposta.id);
    if (nivel === null) return null;
    const maisFunda = nivel - 1 + arvore.profundidadeMaximaDaSubarvore(proposta.id);
    return maisFunda >= PROFUNDIDADE_MAXIMA_RECUSADA ? 'categoria_profundidade_excedida' : null;
  }
}
