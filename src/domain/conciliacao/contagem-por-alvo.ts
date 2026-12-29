import { type AlvoDaConciliacao, chaveDoAlvo } from './alvo-da-conciliacao.js';

export interface QuantasNoAlvo extends AlvoDaConciliacao {
  readonly quantas: number;
}

/** Quantas linhas, ou movimentações, há em cada dia e valor. O alvo que não veio tem zero. */
export class ContagemPorAlvo {
  private readonly quantas: ReadonlyMap<string, number>;

  constructor(contadas: readonly QuantasNoAlvo[]) {
    this.quantas = new Map(contadas.map((contada) => [chaveDoAlvo(contada), contada.quantas]));
  }

  somar(alvos: readonly AlvoDaConciliacao[]): number {
    return alvos.reduce((soma, alvo) => soma + this.em(alvo), 0);
  }

  comAlguma(alvos: readonly AlvoDaConciliacao[]): readonly AlvoDaConciliacao[] {
    return alvos.filter((alvo) => this.em(alvo) > 0);
  }

  private em(alvo: AlvoDaConciliacao): number {
    return this.quantas.get(chaveDoAlvo(alvo)) ?? 0;
  }
}
