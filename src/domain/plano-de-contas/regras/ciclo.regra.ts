import type { CategoriaDoModelo, EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import type { IndiceDoModelo } from '../indice-do-modelo.js';
import { categoriasQueViolam, type RegraDoModelo } from './regra-do-modelo.js';

/**
 * Subindo pelos pais, a categoria volta a si mesma (inclui ser pai de si). Aponta cada categoria
 * do ciclo; quem só desce até um ciclo, sem fazer parte dele, não é apontado.
 */
export class CicloRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo, indice: IndiceDoModelo): ProblemaDoModelo[] {
    return categoriasQueViolam('ciclo', entrada.categorias, (categoria) => voltaASi(categoria, indice));
  }
}

/** Sobe no máximo uma vez por categoria: mais que isso, já passou por um ciclo que não a inclui. */
function voltaASi(inicio: CategoriaDoModelo, indice: IndiceDoModelo): boolean {
  let atual = inicio.paiCodigo;
  for (let passo = 0; atual !== null && passo < indice.totalDeCategorias; passo += 1) {
    if (atual === inicio.codigo) return true;
    atual = indice.categoria(atual)?.paiCodigo ?? null;
  }
  return false;
}
