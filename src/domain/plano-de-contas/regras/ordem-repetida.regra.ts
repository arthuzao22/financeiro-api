import type { EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import { type RegraDoModelo, repeticoes } from './regra-do-modelo.js';

/** Duas linhas da DRE na mesma ordem: aponta a que repete. */
export class OrdemRepetidaRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo): ProblemaDoModelo[] {
    return repeticoes(entrada.linhas, (linha) => linha.ordem).map((linha) => ({
      regra: 'ordem_repetida',
      codigo: linha.codigo,
    }));
  }
}
