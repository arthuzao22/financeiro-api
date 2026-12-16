import type { Arvore } from '../../arvore/arvore.js';
import type { NoDoCentroDeCusto } from '../no-do-centro-de-custo.js';
import type { Recusa, RegraDoCentroDeCusto } from '../regra-do-centro-de-custo.js';

/** O novo pai é o próprio centro ou um descendente dele. */
export class CicloRegra implements RegraDoCentroDeCusto {
  conferir(proposta: NoDoCentroDeCusto, arvore: Arvore<NoDoCentroDeCusto>): Recusa | null {
    return arvore.temCiclo(proposta.id) ? { codigo: 'centro_custo_ciclo' } : null;
  }
}
