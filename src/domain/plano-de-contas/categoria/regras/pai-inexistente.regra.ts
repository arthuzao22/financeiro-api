import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import type { ContextoDaCategoria, RegraDaCategoria } from '../regra-da-categoria.js';

/** O pai não é uma categoria da empresa (inclui id de outra empresa). */
export class PaiInexistenteRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria, contexto: ContextoDaCategoria): string | null {
    if (proposta.paiId === null || contexto.arvore.no(proposta.paiId) !== undefined) return null;
    return 'categoria_pai_inexistente';
  }
}
