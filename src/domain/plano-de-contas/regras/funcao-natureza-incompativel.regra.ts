import type { EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import { naturezaExigidaPela } from '../funcao-da-categoria.js';
import { categoriasQueViolam, type RegraDoModelo } from './regra-do-modelo.js';

/** A natureza da categoria não é a que a função exige. */
export class FuncaoNaturezaIncompativelRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo): ProblemaDoModelo[] {
    return categoriasQueViolam(
      'funcao_natureza_incompativel',
      entrada.categorias,
      (categoria) =>
        categoria.funcao !== null && naturezaExigidaPela(categoria.funcao) !== categoria.natureza,
    );
  }
}
