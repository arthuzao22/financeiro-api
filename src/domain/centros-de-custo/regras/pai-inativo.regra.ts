import type { Arvore } from '../../arvore/arvore.js';
import type { NoDoCentroDeCusto } from '../no-do-centro-de-custo.js';
import { paiDoCentro, type Recusa, type RegraDoCentroDeCusto } from '../regra-do-centro-de-custo.js';

/** Centro ativo sob pai inativo (D43 c: filho ativo exige pai ativo). */
export class PaiInativoRegra implements RegraDoCentroDeCusto {
  conferir(proposta: NoDoCentroDeCusto, arvore: Arvore<NoDoCentroDeCusto>): Recusa | null {
    if (!proposta.ativo) return null;
    return paiDoCentro(proposta, arvore)?.ativo === false ? { codigo: 'centro_custo_pai_inativo' } : null;
  }
}
