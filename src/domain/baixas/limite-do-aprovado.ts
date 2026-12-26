import type { Dinheiro } from '../valores/dinheiro.js';
import type { BaixaDaParcela } from './baixa-da-parcela.js';
import type { PrincipalNaData } from './baixa-sugerida.js';
import type { EncargosAcimaDoLimite, LimiteDeEncargos } from './limite-de-encargos.js';
import type { ToleranciaDeBaixa } from './tolerancia-de-baixa.js';

/** Até quanto de multa e juros se paga num título a pagar que passou por aprovação (D69). */
export class LimiteDoAprovado implements LimiteDeEncargos {
  constructor(private readonly tolerancia: ToleranciaDeBaixa) {}

  conferir(anteriores: readonly BaixaDaParcela[], atual: BaixaDaParcela): EncargosAcimaDoLimite | null {
    const { limite, informado, excesso } = this.tolerancia.conferir(anteriores, atual);
    if (excesso.ehZero()) return null;
    return { codigo: 'baixa_acima_do_aprovado', limite, informado, excesso, totalComEncargos: null };
  }

  maximoPara(anteriores: readonly BaixaDaParcela[], pagamento: PrincipalNaData): Dinheiro {
    return this.tolerancia.maximoPara(anteriores, pagamento);
  }
}
