import { ErroRegra } from '../../shared/errors/index.js';
import type { ParcelaDosEncargos, RegraDeEncargos } from '../titulos/regra-de-encargos.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { Dinheiro } from '../valores/dinheiro.js';
import { Percentual } from '../valores/percentual.js';

/** D69 (b): 2% do principal pago ou R$ 50,00, o que for menor. */
const PERCENTUAL_TOLERADO = Percentual.deTexto('2');
const TETO_EM_CENTAVOS = 5000n;
const TETO = Dinheiro.deCentavos(TETO_EM_CENTAVOS);

/** Uma baixa não estornada da parcela. */
export interface BaixaDaParcela {
  readonly principal: Dinheiro;
  readonly multa: Dinheiro;
  readonly juros: Dinheiro;
  readonly data: DataDeNegocio;
}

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

const encargosDe = (baixa: BaixaDaParcela): Dinheiro => baixa.multa.somar(baixa.juros);
const somar = (valores: readonly Dinheiro[]): Dinheiro =>
  valores.reduce((total, valor) => total.somar(valor), Dinheiro.zero());

/**
 * Até quanto de multa e juros se paga sem nova aprovação (D69). Só para título a pagar com
 * `aprovado_em`: quem chama decide. O desconto não compensa encargo.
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
   * Depois de `Baixa.registrar`, que garante o principal entre zero e o saldo. `anteriores`: as baixas não estornadas da parcela. A baixa que não passa do previsto dela não tem
   * excesso, mesmo que o estorno de outra tenha deixado a soma acima do limite.
   */
  conferir(anteriores: readonly BaixaDaParcela[], atual: BaixaDaParcela): ConferenciaDaTolerancia {
    const baixas = [...anteriores, atual];
    const previsto = somar(baixas.map((baixa) => this.previstoDe(baixa)));
    const tolerancia = ToleranciaDeBaixa.sobre(somar(baixas.map((baixa) => baixa.principal)));
    const limite = previsto.somar(tolerancia);
    const informado = somar(baixas.map(encargosDe));
    const dentro = informado.menorOuIgual(limite) || encargosDe(atual).menorOuIgual(this.previstoDe(atual));
    const excesso = dentro ? Dinheiro.zero() : informado.subtrair(limite);
    return { previsto, tolerancia, limite, informado, excesso };
  }

  /** Com excesso → 422 `baixa_acima_do_aprovado` com `detalhes { limite, informado, excesso }`. */
  exigir(anteriores: readonly BaixaDaParcela[], atual: BaixaDaParcela): void {
    const { limite, informado, excesso } = this.conferir(anteriores, atual);
    if (excesso.ehZero()) return;
    throw new ErroRegra('baixa_acima_do_aprovado', {
      limite: limite.paraDecimal(),
      informado: informado.paraDecimal(),
      excesso: excesso.paraDecimal(),
    });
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
