import type { EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import type { IndiceDoModelo } from '../indice-do-modelo.js';
import { categoriasQueViolam, type RegraDoModelo } from './regra-do-modelo.js';

/** O código do pai não é de nenhuma categoria do modelo. */
export class PaiInexistenteRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo, indice: IndiceDoModelo): ProblemaDoModelo[] {
    return categoriasQueViolam(
      'pai_inexistente',
      entrada.categorias,
      (categoria) => categoria.paiCodigo !== null && indice.paiDe(categoria) === undefined,
    );
  }
}
