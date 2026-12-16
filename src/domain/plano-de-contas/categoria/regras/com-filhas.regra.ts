import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import type { ContextoDaCategoria, RegraDaCategoria } from '../regra-da-categoria.js';

/** Categoria com filhas (ativas ou inativas) é sintética e tem a natureza delas. */
export class ComFilhasRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria, contexto: ContextoDaCategoria): string | null {
    const filhas = contexto.arvore.filhasDe(proposta.id);
    if (filhas.length === 0) return null;
    const outraNatureza = filhas.some((filha) => filha.natureza !== proposta.natureza);
    return proposta.analitica || outraNatureza ? 'categoria_com_filhas' : null;
  }
}
