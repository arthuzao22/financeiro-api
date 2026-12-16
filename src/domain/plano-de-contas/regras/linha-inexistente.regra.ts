import type { EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import type { IndiceDoModelo } from '../indice-do-modelo.js';
import { categoriasQueViolam, type RegraDoModelo } from './regra-do-modelo.js';

/** O código da linha da DRE não é de nenhuma linha do modelo. */
export class LinhaInexistenteRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo, indice: IndiceDoModelo): ProblemaDoModelo[] {
    return categoriasQueViolam(
      'linha_inexistente',
      entrada.categorias,
      (categoria) => categoria.linhaDreCodigo !== null && indice.linhaDe(categoria) === undefined,
    );
  }
}
