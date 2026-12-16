import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import type { ContextoDaCategoria, RegraDaCategoria } from '../regra-da-categoria.js';

/** O novo pai é a própria categoria ou uma descendente dela. */
export class CicloRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria, contexto: ContextoDaCategoria): string | null {
    return contexto.arvore.temCiclo(proposta.id) ? 'categoria_ciclo' : null;
  }
}
