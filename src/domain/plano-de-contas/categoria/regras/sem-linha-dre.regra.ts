import type { NoDaCategoria } from '../../arvore-de-categorias.js';
import { Natureza } from '../../natureza.js';
import type { RegraDaCategoria } from '../regra-da-categoria.js';

/** Analítica de natureza que entra na DRE sem linha da DRE. */
export class SemLinhaDreRegra implements RegraDaCategoria {
  conferir(proposta: NoDaCategoria): string | null {
    const exige = proposta.analitica && Natureza.de(proposta.natureza).exigeLinhaDre();
    return exige && proposta.linhaDreId === null ? 'categoria_sem_linha_dre' : null;
  }
}
