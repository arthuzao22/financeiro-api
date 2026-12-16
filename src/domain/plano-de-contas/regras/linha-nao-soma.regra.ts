import type { EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import type { IndiceDoModelo } from '../indice-do-modelo.js';
import { categoriasQueViolam, type RegraDoModelo } from './regra-do-modelo.js';

/** A categoria aponta uma linha `subtotal` (só a `soma` recebe categorias). */
export class LinhaNaoSomaRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo, indice: IndiceDoModelo): ProblemaDoModelo[] {
    return categoriasQueViolam('linha_nao_soma', entrada.categorias, (categoria) => {
      const linha = indice.linhaDe(categoria);
      return linha !== undefined && linha.tipo !== 'soma';
    });
  }
}
