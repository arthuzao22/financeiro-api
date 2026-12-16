import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import { Natureza } from '../../natureza.js';
import type { RegraDaCategoria } from '../regra-da-categoria.js';

/** Sintética ou patrimonial com linha da DRE (nunca recebem lançamento na DRE). */
export class LinhaDreProibidaRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria): string | null {
    if (proposta.linhaDreId === null) return null;
    const recebe = proposta.analitica && Natureza.de(proposta.natureza).exigeLinhaDre();
    return recebe ? null : 'categoria_linha_dre_proibida';
  }
}
