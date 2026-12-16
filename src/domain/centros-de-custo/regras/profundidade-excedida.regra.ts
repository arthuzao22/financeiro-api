import type { Arvore } from '../../arvore/arvore.js';
import { PROFUNDIDADE_MAXIMA_RECUSADA } from '../../arvore/profundidade-maxima.js';
import type { NoDoCentroDeCusto } from '../no-do-centro-de-custo.js';
import type { Recusa, RegraDoCentroDeCusto } from '../regra-do-centro-de-custo.js';

/**
 * O centro ou o descendente mais fundo dele ficaria a `PROFUNDIDADE_MAXIMA_RECUSADA` níveis ou mais
 * abaixo da raiz (raiz = 0), o teto do gatilho `arvore_tem_ciclo` (D49 b).
 */
export class ProfundidadeExcedidaRegra implements RegraDoCentroDeCusto {
  conferir(proposta: NoDoCentroDeCusto, arvore: Arvore<NoDoCentroDeCusto>): Recusa | null {
    const nivel = arvore.nivelDe(proposta.id);
    if (nivel === null) return null;
    const maisFundo = nivel - 1 + arvore.profundidadeMaximaDaSubarvore(proposta.id);
    return maisFundo >= PROFUNDIDADE_MAXIMA_RECUSADA
      ? { codigo: 'centro_custo_profundidade_excedida' }
      : null;
  }
}
