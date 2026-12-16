import type { CategoriaDoModelo, EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import { Natureza } from '../natureza.js';
import { categoriasQueViolam, type RegraDoModelo } from './regra-do-modelo.js';

/** Sintética ou patrimonial nunca recebem lançamento na DRE. */
function naoRecebeLinha(categoria: CategoriaDoModelo): boolean {
  return !categoria.analitica || !Natureza.de(categoria.natureza).exigeLinhaDre();
}

/** Linha da DRE em categoria sintética ou patrimonial. */
export class LinhaDreProibidaRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo): ProblemaDoModelo[] {
    return categoriasQueViolam(
      'linha_dre_proibida',
      entrada.categorias,
      (categoria) => categoria.linhaDreCodigo !== null && naoRecebeLinha(categoria),
    );
  }
}
