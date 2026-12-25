import type { Dinheiro } from '../valores/dinheiro.js';
import type { RegraDeAprovacao } from './regra-de-aprovacao.js';
import type { SelecaoDeRegra } from './selecao-de-regra.js';
import type { TituloParaAprovacao } from './titulo-para-aprovacao.js';

export interface ExcessoNaAlcada {
  /** Com o valor dele, sem multa nem juros. */
  readonly titulo: TituloParaAprovacao;
  /** O `totalComPedidos`. */
  readonly total: Dinheiro;
  /** O título passou por aprovação e ela ainda vale (`aprovado_em`). */
  readonly aprovado: boolean;
}

/** O total passou do mínimo da regra; no título aprovado, só conta a que a multa e os juros alcançaram. */
function alcancada({ valorMinimo }: RegraDeAprovacao, { titulo, total, aprovado }: ExcessoNaAlcada): boolean {
  if (valorMinimo === null) return !aprovado;
  if (valorMinimo.maiorQue(total)) return false;
  return !aprovado || valorMinimo.maiorQue(titulo.valorTotal);
}

/** Quem decide o pedido de excesso de multa e juros de uma parcela (D75 e, D77 c, i). */
export class RegraDoExcesso {
  constructor(
    /** Com todas as condições da regra. */
    private readonly exata: SelecaoDeRegra,
    /** Com todas menos o valor: para o total que passou do máximo de todas. */
    private readonly semValor: SelecaoDeRegra,
  ) {}

  /**
   * A regra que vale para o total; se nenhuma vale, a mais restritiva entre as alcançadas. `null` = nenhuma:
   * no título aprovado, decide o retrato da aprovação dele.
   */
  escolher(excesso: ExcessoNaAlcada, regras: readonly RegraDeAprovacao[]): RegraDeAprovacao | null {
    const comEncargos = { ...excesso.titulo, valorTotal: excesso.total };
    const alcancadas = regras.filter((regra) => alcancada(regra, excesso));
    return this.exata.escolher(comEncargos, regras) ?? this.semValor.escolher(comEncargos, alcancadas);
  }
}
