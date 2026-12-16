import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import { paiDa, type ContextoDaCategoria, type RegraDaCategoria } from '../regra-da-categoria.js';

/** O pai é analítica (só a sintética agrupa). */
export class PaiAnaliticaRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria, contexto: ContextoDaCategoria): string | null {
    return paiDa(proposta, contexto)?.analitica === true ? 'categoria_pai_analitica' : null;
  }
}
