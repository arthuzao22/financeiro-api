import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import type { ContextoDaCategoria, RegraDaCategoria } from '../regra-da-categoria.js';

/** Categoria inativa com filha ativa. */
export class ComFilhaAtivaRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria, contexto: ContextoDaCategoria): string | null {
    if (proposta.ativo || !contexto.arvore.temFilhaAtiva(proposta.id)) return null;
    return 'categoria_com_filha_ativa';
  }
}
