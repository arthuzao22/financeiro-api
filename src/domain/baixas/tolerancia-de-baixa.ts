import type { ParcelaDosEncargos, RegraDeEncargos } from '../titulos/regra-de-encargos.js';
import { Dinheiro } from '../valores/dinheiro.js';
import { Percentual } from '../valores/percentual.js';
import { encargosDas, type BaixaDaParcela } from './baixa-da-parcela.js';
import type { PrincipalNaData } from './baixa-sugerida.js';

/** D69 (b): 2% do principal pago ou R$ 50,00, o que for menor. */
const PERCENTUAL_TOLERADO = Percentual.deTexto('2');
const TETO_EM_CENTAVOS = 5000n;
const TETO = Dinheiro.deCentavos(TETO_EM_CENTAVOS);

/** Multa e juros, somados em todas as baixas da parcela. */
export interface ConferenciaDaTolerancia {
  /** O que a regra do título aprovado calcula. */
  readonly previsto: Dinheiro;
  readonly tolerancia: Dinheiro;
  /** `previsto` + `tolerancia`. */
  readonly limite: Dinheiro;
  readonly informado: Dinheiro;
  /** O que passou do limite; zero = a baixa não pede nova aprovação. */
  readonly excesso: Dinheiro;
}

const somar = (valores: readonly Dinheiro[]): Dinheiro =>
  valores.reduce((total, valor) => total.somar(valor), Dinheiro.zero());

/**
 * Até quanto de multa e juros se paga sem nova aprovação (D69). Para título a pagar com `aprovado_em`
 * (`LimiteDoAprovado`) e, dentro de `LimiteSemAprovacao`, para o que já estava na faixa sem aprovação
 * (D75 c).
 */
export class ToleranciaDeBaixa {
  constructor(
    private readonly regra: RegraDeEncargos,
    private readonly parcela: ParcelaDosEncargos,
  ) {}

  /** A tolerância da parcela, com a regra de encargos dela. */
  static da(parcela: ParcelaDosEncargos & { readonly encargos: RegraDeEncargos }): ToleranciaDeBaixa {
    return new ToleranciaDeBaixa(parcela.encargos, parcela);
  }

  /**
   * Depois de `Baixa.registrar`, que garante o principal entre zero e o saldo. `anteriores`: as baixas não
   * estornadas da parcela. A baixa que não passa do previsto dela não tem excesso, mesmo que o estorno de outra
   * tenha deixado a soma acima do limite.
   */
  conferir(anteriores: readonly BaixaDaParcela[], atual: BaixaDaParcela): ConferenciaDaTolerancia {
    const baixas = [...anteriores, atual];
    const previsto = somar(baixas.map((baixa) => this.previstoDe(baixa)));
    const tolerancia = ToleranciaDeBaixa.sobre(somar(baixas.map((baixa) => baixa.principal)));
    const limite = previsto.somar(tolerancia);
    const informado = encargosDas(baixas);
    const dentro =
      informado.menorOuIgual(limite) || encargosDas([atual]).menorOuIgual(this.previstoDe(atual));
    const excesso = dentro ? Dinheiro.zero() : informado.subtrair(limite);
    return { previsto, tolerancia, limite, informado, excesso };
  }

  /** O que resta do limite ou, se for mais, o previsto desta baixa: a mesma exceção de `conferir`. */
  maximoPara(anteriores: readonly BaixaDaParcela[], { principal, data }: PrincipalNaData): Dinheiro {
    const semEncargo = { principal, data, multa: Dinheiro.zero(), juros: Dinheiro.zero() };
    const { limite, informado: pagos } = this.conferir(anteriores, semEncargo);
    const resta = limite.subtrair(pagos);
    const previsto = this.previstoDe(semEncargo);
    return resta.maiorQue(previsto) ? resta : previsto;
  }

  /** O saldo da época muda com estornos e só interessa ao desconto: vai o valor da parcela. */
  private previstoDe({ principal, data }: BaixaDaParcela): Dinheiro {
    const pagamento = { principal, saldoAntes: this.parcela.valor, data };
    const { multa, juros } = this.regra.calcular(this.parcela, pagamento);
    return multa.somar(juros);
  }

  private static sobre(principal: Dinheiro): Dinheiro {
    const percentual = principal.multiplicar(PERCENTUAL_TOLERADO);
    return percentual.menorQue(TETO) ? percentual : TETO;
  }
}
