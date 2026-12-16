import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import { paiDa, type ContextoDaCategoria, type RegraDaCategoria } from '../regra-da-categoria.js';

/** Categoria ativa sob pai inativo. */
export class PaiInativoRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria, contexto: ContextoDaCategoria): string | null {
    if (!proposta.ativo) return null;
    return paiDa(proposta, contexto)?.ativo === false ? 'categoria_pai_inativo' : null;
  }
}
