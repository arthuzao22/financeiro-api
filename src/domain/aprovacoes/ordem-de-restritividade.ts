import type { RegraDeAprovacao } from './regra-de-aprovacao.js';

/** Qual de duas regras que se aplicam ao mesmo título vale (D60 e). Ordem total e transitiva. */
export interface OrdemDeRestritividade {
  /** Negativo: `a` vale antes de `b` (mesma convenção do `sort`). Zero só para a mesma regra. */
  comparar(a: RegraDeAprovacao, b: RegraDeAprovacao): number;
}
