import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio, DiaDaSemana } from '../valores/data-de-negocio.js';
import { Dinheiro } from '../valores/dinheiro.js';
import { Percentual, UNIDADES_POR_CEM_POR_CENTO } from '../valores/percentual.js';

const CODIGO = 'encargos_invalidos';

/** Juros ao mês pró-rata por dias corridos / 30 (D50 c). */
const DIAS_DO_MES_COMERCIAL = 30;

/** Vencimento no fim de semana: sem encargos até a segunda seguinte (feriados fora, P-32). */
const DIAS_ATE_A_SEGUNDA: Partial<Readonly<Record<DiaDaSemana, number>>> = { sabado: 2, domingo: 1 };

export interface CamposDosEncargos {
  /** Multa % (0 a 100), uma vez, sobre o principal pago depois do vencimento. */
  readonly multa: Percentual;
  /** Juros simples % ao mês (0 a 100), pró-rata por dia, sobre o principal pago. */
  readonly jurosAoMes: Percentual;
  /** Desconto em valor fixo (0 = sem desconto). */
  readonly desconto: Dinheiro;
  /** Último dia (inclusivo) do desconto; obrigatório com desconto, nulo sem. */
  readonly descontoAte: DataDeNegocio | null;
}

export interface ParcelaDosEncargos {
  readonly valor: Dinheiro;
  readonly vencimento: DataDeNegocio;
}

export interface PagamentoDaParcela {
  /** Principal quitado neste pagamento (a base da multa e dos juros). */
  readonly principal: Dinheiro;
  /** Principal em aberto da parcela antes deste pagamento (sem baixa anterior = valor da parcela). */
  readonly saldoAntes: Dinheiro;
  readonly data: DataDeNegocio;
}

export interface Encargos {
  readonly multa: Dinheiro;
  readonly juros: Dinheiro;
  readonly desconto: Dinheiro;
}

/**
 * Regra de juros, multa e desconto da parcela (D50 c). Imutável e pura. Cada componente arredonda
 * meio-para-par UMA vez; juros nunca incidem sobre a multa. Sem teto legal. Recusas → 422
 * `encargos_invalidos` com `detalhes.motivo`.
 */
export class RegraDeEncargos {
  private constructor(private readonly campos: CamposDosEncargos) {}

  /** Regra vazia: tudo zero. */
  static vazia(): RegraDeEncargos {
    const zero = Percentual.deTexto('0');
    return new RegraDeEncargos({
      multa: zero,
      jurosAoMes: zero,
      desconto: Dinheiro.zero(),
      descontoAte: null,
    });
  }

  static de(campos: CamposDosEncargos): RegraDeEncargos {
    if (RegraDeEncargos.acimaDeCem(campos.multa) || RegraDeEncargos.acimaDeCem(campos.jurosAoMes)) {
      RegraDeEncargos.recusar('percentual_fora_da_faixa');
    }
    if (campos.desconto.ehNegativo()) RegraDeEncargos.recusar('desconto_negativo');
    if (!campos.desconto.ehZero() && campos.descontoAte === null) {
      RegraDeEncargos.recusar('desconto_sem_data');
    }
    if (campos.desconto.ehZero() && campos.descontoAte !== null) RegraDeEncargos.recusar('data_sem_desconto');
    return new RegraDeEncargos(campos);
  }

  get multa(): Percentual {
    return this.campos.multa;
  }

  get jurosAoMes(): Percentual {
    return this.campos.jurosAoMes;
  }

  get desconto(): Dinheiro {
    return this.campos.desconto;
  }

  get descontoAte(): DataDeNegocio | null {
    return this.campos.descontoAte;
  }

  /** Desconto < valor da parcela e `descontoAte` ≤ vencimento; senão recusa. */
  conferir(parcela: ParcelaDosEncargos): void {
    if (this.campos.desconto.maiorOuIgual(parcela.valor)) {
      RegraDeEncargos.recusar('desconto_maior_que_parcela');
    }
    const ate = this.campos.descontoAte;
    if (ate?.maiorQue(parcela.vencimento) === true) RegraDeEncargos.recusar('desconto_depois_do_vencimento');
  }

  /**
   * Encargos de um pagamento (D50 c'). Confere a regra contra a parcela antes. O desconto vale só
   * para quem quita a parcela inteira de uma vez até `descontoAte` (inclusive): sem baixa anterior
   * (`saldoAntes` = valor) e principal = `saldoAntes`; senão 0. Depois do vencimento (ou da segunda
   * seguinte, se ele cai no fim de semana): multa sobre o principal e juros de
   * principal × % × dias ÷ 30, com os dias desde o vencimento original. Cada pagamento arredonda
   * por conta própria.
   */
  calcular(parcela: ParcelaDosEncargos, pagamento: PagamentoDaParcela): Encargos {
    this.conferir(parcela);
    RegraDeEncargos.exigirPagamentoCoerente(parcela, pagamento);
    const zero = Dinheiro.zero();
    if (!pagamento.data.maiorQue(RegraDeEncargos.limiteSemEncargos(parcela.vencimento))) {
      return { multa: zero, juros: zero, desconto: this.descontoDo(parcela, pagamento) };
    }
    const dias = parcela.vencimento.diasAte(pagamento.data);
    return {
      multa: pagamento.principal.multiplicar(this.campos.multa),
      juros: pagamento.principal.aplicarProRata(this.campos.jurosAoMes, dias, DIAS_DO_MES_COMERCIAL),
      desconto: zero,
    };
  }

  private descontoDo(parcela: ParcelaDosEncargos, pagamento: PagamentoDaParcela): Dinheiro {
    const ate = this.campos.descontoAte;
    const noPrazo = ate !== null && !pagamento.data.maiorQue(ate);
    const quitaDeUmaVez =
      pagamento.saldoAntes.igual(parcela.valor) && pagamento.principal.igual(pagamento.saldoAntes);
    return noPrazo && quitaDeUmaVez ? this.campos.desconto : Dinheiro.zero();
  }

  /** 0 < principal ≤ saldoAntes ≤ valor: chega já conferido pela baixa (violação = `Error`, 500). */
  private static exigirPagamentoCoerente(parcela: ParcelaDosEncargos, pagamento: PagamentoDaParcela): void {
    const { principal, saldoAntes } = pagamento;
    if (
      !principal.maiorQue(Dinheiro.zero()) ||
      principal.maiorQue(saldoAntes) ||
      saldoAntes.maiorQue(parcela.valor)
    ) {
      throw new Error('RegraDeEncargos.calcular: exige 0 < principal ≤ saldoAntes ≤ valor da parcela.');
    }
  }

  private static limiteSemEncargos(vencimento: DataDeNegocio): DataDeNegocio {
    return vencimento.somarDias(DIAS_ATE_A_SEGUNDA[vencimento.diaDaSemana()] ?? 0);
  }

  private static acimaDeCem(percentual: Percentual): boolean {
    return percentual.unidades > UNIDADES_POR_CEM_POR_CENTO;
  }

  private static recusar(motivo: string): never {
    throw new ErroRegra(CODIGO, { motivo });
  }
}
