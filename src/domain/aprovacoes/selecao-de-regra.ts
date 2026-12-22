import type { CriterioDaRegra } from './criterio-da-regra.js';
import type { OrdemDeRestritividade } from './ordem-de-restritividade.js';
import type { RegraDeAprovacao } from './regra-de-aprovacao.js';
import type { TituloParaAprovacao } from './titulo-para-aprovacao.js';

/**
 * Escolhe UMA regra para o título (RN-09, D60 e): entre as ativas que atendem a todos os critérios,
 * a mais restritiva. Os níveis das outras não se somam. Não depende da ordem da lista.
 */
export class SelecaoDeRegra {
  constructor(
    private readonly criterios: readonly CriterioDaRegra[],
    private readonly ordem: OrdemDeRestritividade,
  ) {}

  /** A regra que vale, ou `null` quando nenhuma se aplica (o título fica `aberto`). */
  escolher(titulo: TituloParaAprovacao, regras: readonly RegraDeAprovacao[]): RegraDeAprovacao | null {
    const aplicaveis = regras.filter((regra) => regra.ativo && this.atende(regra, titulo));
    return aplicaveis.toSorted((a, b) => this.ordem.comparar(a, b))[0] ?? null;
  }

  private atende(regra: RegraDeAprovacao, titulo: TituloParaAprovacao): boolean {
    return this.criterios.every((criterio) => criterio.atende(regra, titulo));
  }
}
