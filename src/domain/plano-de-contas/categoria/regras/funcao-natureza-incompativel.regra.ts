import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import { naturezaExigidaPela } from '../../funcao-da-categoria.js';
import type { RegraDaCategoria } from '../regra-da-categoria.js';

/** A natureza não é a que a função exige. */
export class FuncaoNaturezaIncompativelRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria): string | null {
    const { funcao } = proposta;
    if (funcao === null || naturezaExigidaPela(funcao) === proposta.natureza) return null;
    return 'categoria_funcao_natureza_incompativel';
  }
}
