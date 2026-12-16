import type { Arvore } from '../arvore/arvore.js';
import type { NoDoCentroDeCusto } from './no-do-centro-de-custo.js';

/** O código do erro (422) e os detalhes que o painel mostra. */
export interface Recusa {
  readonly codigo: string;
  readonly detalhes?: Readonly<Record<string, unknown>>;
}

/**
 * Uma regra do centro de custo da empresa (S3.7, D43 c, D49) sobre o centro como ficará: recebe a
 * árvore JÁ com a proposta e devolve a recusa (422) ou `null` se a proposta passa.
 */
export interface RegraDoCentroDeCusto {
  conferir(proposta: NoDoCentroDeCusto, arvore: Arvore<NoDoCentroDeCusto>): Recusa | null;
}

/** O pai da proposta, se ela tem um que existe na árvore. */
export function paiDoCentro(
  proposta: NoDoCentroDeCusto,
  arvore: Arvore<NoDoCentroDeCusto>,
): NoDoCentroDeCusto | undefined {
  return proposta.paiId === null ? undefined : arvore.no(proposta.paiId);
}
