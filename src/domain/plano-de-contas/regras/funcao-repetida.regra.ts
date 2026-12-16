import type { EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import { type RegraDoModelo, repeticoes } from './regra-do-modelo.js';

/** Uma função em mais de uma categoria: aponta as que repetem. */
export class FuncaoRepetidaRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo): ProblemaDoModelo[] {
    return repeticoes(entrada.categorias, (categoria) => categoria.funcao).map((categoria) => ({
      regra: 'funcao_repetida',
      codigo: categoria.codigo,
    }));
  }
}
