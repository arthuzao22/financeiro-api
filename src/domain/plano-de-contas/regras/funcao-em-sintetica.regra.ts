import type { EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import { categoriasQueViolam, type RegraDoModelo } from './regra-do-modelo.js';

/** Função em categoria sintética (a sintética não recebe lançamento). */
export class FuncaoEmSinteticaRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo): ProblemaDoModelo[] {
    return categoriasQueViolam(
      'funcao_em_sintetica',
      entrada.categorias,
      (categoria) => categoria.funcao !== null && !categoria.analitica,
    );
  }
}
