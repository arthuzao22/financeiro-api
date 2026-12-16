import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import type { RegraDaCategoria } from '../regra-da-categoria.js';

/** Função em categoria sintética (só a analítica recebe lançamento). */
export class FuncaoEmSinteticaRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria): string | null {
    return proposta.funcao !== null && !proposta.analitica ? 'categoria_funcao_em_sintetica' : null;
  }
}
