import type { EntradaDoModelo, ProblemaDoModelo, RegraDeProblema } from '../entrada-do-modelo.js';
import { type RegraDoModelo, repeticoes } from './regra-do-modelo.js';

const REGRA: RegraDeProblema = 'codigo_repetido';

/** Código repetido entre as linhas ou entre as categorias (cada código uma vez). */
export class CodigoRepetidoRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo): ProblemaDoModelo[] {
    const codigos = [
      ...repeticoes(entrada.linhas, (linha) => linha.codigo),
      ...repeticoes(entrada.categorias, (categoria) => categoria.codigo),
    ].map((item) => item.codigo);
    return [...new Set(codigos)].map((codigo) => ({ regra: REGRA, codigo }));
  }
}
