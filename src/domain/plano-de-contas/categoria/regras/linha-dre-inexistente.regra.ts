import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import type { ContextoDaCategoria, RegraDaCategoria } from '../regra-da-categoria.js';

/** A linha da DRE não é da empresa (inclui id de outra empresa). */
export class LinhaDreInexistenteRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria, contexto: ContextoDaCategoria): string | null {
    const { linhaDreId } = proposta;
    if (linhaDreId === null || contexto.linhas.has(linhaDreId)) return null;
    return 'linha_dre_inexistente';
  }
}
