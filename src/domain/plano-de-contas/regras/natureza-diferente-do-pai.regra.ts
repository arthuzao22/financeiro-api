import type { EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import type { IndiceDoModelo } from '../indice-do-modelo.js';
import { categoriasQueViolam, type RegraDoModelo } from './regra-do-modelo.js';

/** A filha tem natureza diferente da do pai. */
export class NaturezaDiferenteDoPaiRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo, indice: IndiceDoModelo): ProblemaDoModelo[] {
    return categoriasQueViolam('natureza_diferente_do_pai', entrada.categorias, (categoria) => {
      const pai = indice.paiDe(categoria);
      return pai !== undefined && pai.natureza !== categoria.natureza;
    });
  }
}
