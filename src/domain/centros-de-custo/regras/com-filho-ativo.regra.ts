import type { Arvore } from '../../arvore/arvore.js';
import type { NoDoCentroDeCusto } from '../no-do-centro-de-custo.js';
import type { Recusa, RegraDoCentroDeCusto } from '../regra-do-centro-de-custo.js';

/** Centro inativo com filho ativo (D43 c); os detalhes dizem quantos filhos ativos há. */
export class ComFilhoAtivoRegra implements RegraDoCentroDeCusto {
  conferir(proposta: NoDoCentroDeCusto, arvore: Arvore<NoDoCentroDeCusto>): Recusa | null {
    if (proposta.ativo) return null;
    const filhosAtivos = arvore.filhasDe(proposta.id).filter((filho) => filho.ativo).length;
    return filhosAtivos === 0 ? null : { codigo: 'centro_custo_com_filho_ativo', detalhes: { filhosAtivos } };
  }
}
