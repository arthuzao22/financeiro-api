import type { EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import type { IndiceDoModelo } from '../indice-do-modelo.js';
import { categoriasQueViolam, type RegraDoModelo } from './regra-do-modelo.js';

/** O pai é analítico (só a sintética tem filhas). */
export class PaiAnaliticoRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo, indice: IndiceDoModelo): ProblemaDoModelo[] {
    return categoriasQueViolam(
      'pai_analitico',
      entrada.categorias,
      (categoria) => indice.paiDe(categoria)?.analitica === true,
    );
  }
}
