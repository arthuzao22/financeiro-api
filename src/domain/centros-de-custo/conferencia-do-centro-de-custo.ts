import type { Arvore } from '../arvore/arvore.js';
import type { NoDoCentroDeCusto } from './no-do-centro-de-custo.js';
import type { Recusa, RegraDoCentroDeCusto } from './regra-do-centro-de-custo.js';
import { CicloRegra } from './regras/ciclo.regra.js';
import { ComFilhoAtivoRegra } from './regras/com-filho-ativo.regra.js';
import { PaiInativoRegra } from './regras/pai-inativo.regra.js';
import { PaiInexistenteRegra } from './regras/pai-inexistente.regra.js';
import { ProfundidadeExcedidaRegra } from './regras/profundidade-excedida.regra.js';

/**
 * As regras do centro de custo (S3.7, D43 c, D49), na ordem em que recusam. Regra nova = classe nova
 * em `regras/` e uma linha aqui. Espelham o gatilho `centros_custo_conferir` (que fica como última
 * barreira) e acrescentam a de profundidade.
 */
export const REGRAS_DO_CENTRO_DE_CUSTO: readonly RegraDoCentroDeCusto[] = Object.freeze([
  new PaiInexistenteRegra(),
  new CicloRegra(),
  new ProfundidadeExcedidaRegra(),
  new PaiInativoRegra(),
  new ComFilhoAtivoRegra(),
]);

/**
 * Confere o centro de custo como ficará (criar, alterar, mover, ativar, desativar) contra todas as
 * regras, sem `switch` por ação: o estado final decide.
 */
export class ConferenciaDoCentroDeCusto {
  /** A primeira recusa, ou `null`. `arvore` já tem a proposta. */
  primeiraRecusa(proposta: NoDoCentroDeCusto, arvore: Arvore<NoDoCentroDeCusto>): Recusa | null {
    for (const regra of REGRAS_DO_CENTRO_DE_CUSTO) {
      const recusa = regra.conferir(proposta, arvore);
      if (recusa !== null) return recusa;
    }
    return null;
  }
}
