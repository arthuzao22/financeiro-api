import type { EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import { Natureza } from '../natureza.js';
import { categoriasQueViolam, type RegraDoModelo } from './regra-do-modelo.js';

/** Analítica de natureza que entra na DRE sem linha da DRE. */
export class LinhaDreObrigatoriaRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo): ProblemaDoModelo[] {
    return categoriasQueViolam(
      'linha_dre_obrigatoria',
      entrada.categorias,
      (categoria) =>
        categoria.analitica &&
        Natureza.de(categoria.natureza).exigeLinhaDre() &&
        categoria.linhaDreCodigo === null,
    );
  }
}
