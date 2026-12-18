import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { Dinheiro } from '../valores/dinheiro.js';
import { intervaloDoParcelamento, type CamposDoIntervalo } from './intervalo-do-parcelamento.js';

const CODIGO = 'parcelamento_invalido';

/** D50 (a): de 1 a 360 parcelas. */
export const MAXIMO_DE_PARCELAS = 360;

/** Teto de `numeric(15,2)`: 9.999.999.999.999,99 em centavos. */
const TETO_DO_TOTAL = 999_999_999_999_999n;

export interface ParcelaPrevista {
  /** Na edição (D54 c): a parcela gravada que esta prevista altera; ausente = parcela nova. */
  readonly id?: string | undefined;
  readonly numero: number;
  readonly valor: Dinheiro;
  readonly vencimento: DataDeNegocio;
}

export interface PedidoDeParcelasIguais {
  readonly total: Dinheiro;
  readonly quantidade: number;
  readonly primeiroVencimento: DataDeNegocio;
  readonly intervalo: CamposDoIntervalo;
}

export interface ParcelaInformada {
  /** Na edição (D54 c): a parcela gravada que esta altera; segue para a prevista. */
  readonly id?: string | undefined;
  readonly valor: Dinheiro;
  readonly vencimento: DataDeNegocio;
}

/**
 * As parcelas de um título (D50 a, D21, RN-06). Imutável; nasce válido: numeradas de 1 a N pela
 * ordem do vencimento, cada uma > 0 e a soma é o total. Recusa → 422 `parcelamento_invalido` com
 * `detalhes.motivo`.
 */
export class Parcelamento {
  private constructor(
    readonly parcelas: readonly ParcelaPrevista[],
    readonly total: Dinheiro,
  ) {}

  /**
   * Partes iguais (D21): base truncada, a última leva o resto (10000 / 3 = 3333 · 3333 · 3334).
   * A parcela k vence em 1ª + (k − 1) × intervalo. Total menor que a quantidade → recusa.
   */
  static emPartesIguais(pedido: PedidoDeParcelasIguais): Parcelamento {
    Parcelamento.exigirQuantidade(pedido.quantidade);
    const intervalo = intervaloDoParcelamento(pedido.intervalo);
    Parcelamento.exigirTotal(pedido.total);
    if (pedido.total.centavos < BigInt(pedido.quantidade)) Parcelamento.recusar('parcela_sem_valor');
    const parcelas = pedido.total.distribuir(pedido.quantidade).map((valor, indice) => ({
      numero: indice + 1,
      valor,
      vencimento: intervalo.vencimentoDa(pedido.primeiroVencimento, indice),
    }));
    return new Parcelamento(parcelas, pedido.total);
  }

  /** Parcelas informadas uma a uma: cada uma > 0; numeradas pela ordem do vencimento. */
  static manual(informadas: readonly ParcelaInformada[]): Parcelamento {
    Parcelamento.exigirQuantidade(informadas.length);
    if (informadas.some((parcela) => !parcela.valor.maiorQue(Dinheiro.zero()))) {
      Parcelamento.recusar('parcela_sem_valor');
    }
    const total = informadas.reduce((soma, parcela) => soma.somar(parcela.valor), Dinheiro.zero());
    Parcelamento.exigirTotal(total);
    const ordenadas = [...informadas].sort((a, b) => b.vencimento.diasAte(a.vencimento));
    const parcelas = ordenadas.map((parcela, indice) => ({ numero: indice + 1, ...parcela }));
    return new Parcelamento(parcelas, total);
  }

  private static exigirQuantidade(quantidade: number): void {
    if (Number.isSafeInteger(quantidade) && quantidade >= 1 && quantidade <= MAXIMO_DE_PARCELAS) return;
    Parcelamento.recusar('quantidade_fora_da_faixa');
  }

  private static exigirTotal(total: Dinheiro): void {
    if (total.maiorQue(Dinheiro.zero()) && total.centavos <= TETO_DO_TOTAL) return;
    Parcelamento.recusar('total_fora_da_faixa');
  }

  private static recusar(motivo: string): never {
    throw new ErroRegra(CODIGO, { motivo });
  }
}
