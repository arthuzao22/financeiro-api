import type { Dinheiro } from '../valores/dinheiro.js';
import type { CriterioDaRegra } from './criterio-da-regra.js';
import type { RegraDeAprovacao } from './regra-de-aprovacao.js';
import type { TituloParaAprovacao } from './titulo-para-aprovacao.js';

/** Onde o título está em relação às regras que casam com o tipo e o destino dele. */
export interface FaixasDoTitulo {
  /** O menor valor mínimo acima do valor do título; `null` = nenhum. */
  readonly proxima: Dinheiro | null;
  /** Alguma regra já vale para o valor do título sozinho. */
  readonly naFaixa: boolean;
}

export const SEM_FAIXAS: FaixasDoTitulo = Object.freeze({ proxima: null, naFaixa: false });

/** Quanto o título pode crescer com multa e juros antes de exigir aprovação (D75). */
export class FaixasDeAprovacao {
  constructor(
    private readonly semValor: readonly CriterioDaRegra[],
    private readonly valor: CriterioDaRegra,
  ) {}

  doTitulo(titulo: TituloParaAprovacao, regras: readonly RegraDeAprovacao[]): FaixasDoTitulo {
    const casam = regras.filter(
      (regra) => regra.ativo && this.semValor.every((criterio) => criterio.atende(regra, titulo)),
    );
    const [proxima = null] = casam
      .map((regra) => regra.valorMinimo)
      .filter((minimo) => minimo !== null)
      .filter((minimo) => minimo.maiorQue(titulo.valorTotal))
      .toSorted((a, b) => (a.menorQue(b) ? -1 : 1));
    return { proxima, naFaixa: casam.some((regra) => this.valor.atende(regra, titulo)) };
  }
}
