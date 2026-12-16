import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import { paiDa, type ContextoDaCategoria, type RegraDaCategoria } from '../regra-da-categoria.js';

/** A filha tem a natureza do pai. */
export class NaturezaDiferenteDoPaiRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria, contexto: ContextoDaCategoria): string | null {
    const pai = paiDa(proposta, contexto);
    if (pai === undefined || pai.natureza === proposta.natureza) return null;
    return 'categoria_natureza_diferente_do_pai';
  }
}
