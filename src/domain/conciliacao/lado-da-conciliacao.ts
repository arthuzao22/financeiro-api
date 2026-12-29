import { ErroRegra } from '../../shared/errors/index.js';
import { Dinheiro } from '../valores/dinheiro.js';
import { somarValores } from '../valores/somar-valores.js';

/** Uma linha do extrato ou uma movimentação que a pessoa escolheu, relida do banco. */
export interface ItemAConciliar {
  readonly id: string;
  /** Com sinal: saída é negativa. */
  readonly valor: Dinheiro;
  /** Já está numa conciliação ativa. */
  readonly conciliado: boolean;
}

export interface LinhaAConciliar extends ItemAConciliar {
  /** A importação dela foi desfeita. */
  readonly anulada: boolean;
}

/** O que um lado (extrato ou livro) soma. `entradas` e `saidas` sem sinal; `total` com sinal. */
export class LadoDaConciliacao {
  private constructor(
    readonly entradas: Dinheiro,
    readonly saidas: Dinheiro,
  ) {}

  static de(itens: readonly Pick<ItemAConciliar, 'valor'>[]): LadoDaConciliacao {
    const valores = itens.map(({ valor }) => valor);
    const entradas = somarValores(valores.filter((valor) => !valor.ehNegativo()));
    const negativas = somarValores(valores.filter((valor) => valor.ehNegativo()));
    return new LadoDaConciliacao(entradas, Dinheiro.zero().subtrair(negativas));
  }

  get total(): Dinheiro {
    return this.entradas.subtrair(this.saidas);
  }
}

/**
 * RN-20: a soma com sinal dos dois lados é igual ao centavo, sem tolerância. A diferença nunca é ajustada
 * sozinha: vira antes uma movimentação classificada. `diferenca` é extrato menos livro.
 */
export function exigirSomaIgual(extrato: LadoDaConciliacao, livro: LadoDaConciliacao): void {
  if (extrato.total.igual(livro.total)) return;
  throw new ErroRegra('conciliacao_soma_diferente', {
    totalDoExtrato: extrato.total.paraDecimal(),
    totalDoLivro: livro.total.paraDecimal(),
    diferenca: extrato.total.subtrair(livro.total).paraDecimal(),
  });
}
