import type { Arvore } from '../../arvore/arvore.js';
import type { NoDoCentroDeCusto } from '../no-do-centro-de-custo.js';
import type { Recusa, RegraDoCentroDeCusto } from '../regra-do-centro-de-custo.js';

/** O pai não é um centro de custo da empresa (inclui id de outra empresa). */
export class PaiInexistenteRegra implements RegraDoCentroDeCusto {
  conferir(proposta: NoDoCentroDeCusto, arvore: Arvore<NoDoCentroDeCusto>): Recusa | null {
    if (proposta.paiId === null || arvore.no(proposta.paiId) !== undefined) return null;
    return { codigo: 'centro_custo_pai_inexistente' };
  }
}
