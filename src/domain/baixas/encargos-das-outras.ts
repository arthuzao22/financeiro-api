import { Dinheiro } from '../valores/dinheiro.js';

/** Multa e juros já pagos numa parcela e o teto aprovado que vale para ela (zero = nenhum). */
export interface EncargosComTeto {
  readonly encargos: Dinheiro;
  readonly teto: Dinheiro;
}

/** Multa e juros das outras parcelas do título. */
export interface EncargosDasOutras {
  /** Os que ocupam a faixa de aprovação. */
  readonly contam: Dinheiro;
  /** Os que um teto aprovado cobre: fora da faixa, mas dentro do total. */
  readonly cobertos: Dinheiro;
}

const somar = (parcelas: readonly EncargosComTeto[]): Dinheiro =>
  parcelas.reduce((total, { encargos }) => total.somar(encargos), Dinheiro.zero());

const coberta = ({ encargos, teto }: EncargosComTeto): boolean => encargos.menorOuIgual(teto);

/** D77 h: a parcela dentro do teto dela é coberta; a que passou conta inteira, não só o que passou. */
export function separarPorTeto(parcelas: readonly EncargosComTeto[]): EncargosDasOutras {
  return {
    contam: somar(parcelas.filter((parcela) => !coberta(parcela))),
    cobertos: somar(parcelas.filter(coberta)),
  };
}
