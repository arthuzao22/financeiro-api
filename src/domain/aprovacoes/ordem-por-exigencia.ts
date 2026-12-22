import type { OrdemDeRestritividade } from './ordem-de-restritividade.js';
import type { RegraDeAprovacao } from './regra-de-aprovacao.js';

type Comparacao = (a: RegraDeAprovacao, b: RegraDeAprovacao) => number;

/** Pessoas diferentes que a regra exige: ninguém aprova dois níveis (RN-08). */
const pessoasExigidas = (regra: RegraDeAprovacao): number =>
  regra.niveis.reduce((soma, nivel) => soma + nivel.aprovacoesMinimas, 0);

/** O primeiro que diferir decide. O id (UUIDv7) é comparado como texto: a regra mais antiga vale. */
const COMPARACOES: readonly Comparacao[] = [
  (a, b) => b.niveis.length - a.niveis.length,
  (a, b) => pessoasExigidas(b) - pessoasExigidas(a),
  (a, b) => b.prioridade - a.prioridade,
  (a, b) => Number(a.id > b.id) - Number(a.id < b.id),
];

/**
 * "Mais restritiva" (D60 e): mais níveis → maior soma dos mínimos → maior prioridade → menor id.
 * A quantidade de aprovadores fica de fora: com papel, ela muda conforme quem está ativo no dia.
 */
export class OrdemPorExigencia implements OrdemDeRestritividade {
  comparar(a: RegraDeAprovacao, b: RegraDeAprovacao): number {
    for (const comparacao of COMPARACOES) {
      const diferenca = comparacao(a, b);
      if (diferenca !== 0) return diferenca;
    }
    return 0;
  }
}
