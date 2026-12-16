import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import { linhaDa, type ContextoDaCategoria, type RegraDaCategoria } from '../regra-da-categoria.js';

/** A linha da DRE é um subtotal (só a linha soma recebe categorias). */
export class LinhaDreNaoSomaRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria, contexto: ContextoDaCategoria): string | null {
    const linha = linhaDa(proposta, contexto);
    return linha !== undefined && linha.tipo !== 'soma' ? 'linha_dre_nao_soma' : null;
  }
}
