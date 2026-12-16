import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import type { RegraDaCategoria } from '../regra-da-categoria.js';

/**
 * Categoria com função fica ativa (D47 b): os lançamentos automáticos (S4) acham a categoria pela
 * função. Recusa desativar a que tem função e atribuir função a uma inativa.
 */
export class FuncaoExigeAtivaRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria): string | null {
    return proposta.funcao !== null && !proposta.ativo ? 'categoria_funcao_exige_ativa' : null;
  }
}
