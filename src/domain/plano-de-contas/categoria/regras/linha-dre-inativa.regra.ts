import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import { linhaDa, type ContextoDaCategoria, type RegraDaCategoria } from '../regra-da-categoria.js';

/** Categoria ativa numa linha da DRE inativa. */
export class LinhaDreInativaRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria, contexto: ContextoDaCategoria): string | null {
    if (!proposta.ativo) return null;
    return linhaDa(proposta, contexto)?.ativo === false ? 'linha_dre_inativa' : null;
  }
}
