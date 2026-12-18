import { ErroRegra } from '../../shared/errors/index.js';
import { Dinheiro } from '../valores/dinheiro.js';
import { UNIDADES_POR_CEM_POR_CENTO, type Percentual } from '../valores/percentual.js';

/** D50 (b): até 100 linhas por título (o validator da rota recusa antes, com 400). */
export const MAXIMO_DE_LINHAS_DO_RATEIO = 100;

const ZERO = 0n;

export const MODOS_DO_RATEIO = ['percentual', 'valor'] as const;
export type ModoDoRateio = (typeof MODOS_DO_RATEIO)[number];

/**
 * O modo de um rateio já gravado (um por título): linhas com percentual → `percentual`; sem →
 * `valor`.
 */
export function modoDoRateio(linhas: readonly { readonly percentual: unknown }[]): ModoDoRateio {
  return linhas.some((linha) => linha.percentual !== null) ? 'percentual' : 'valor';
}

/** Para onde vai a linha: categoria e, opcionalmente, centro de custo. */
export interface DestinoDoRateio {
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
}

export interface LinhaPorPercentual extends DestinoDoRateio {
  readonly percentual: Percentual;
}

export interface LinhaPorValor extends DestinoDoRateio {
  readonly valor: Dinheiro;
}

/** Linha calculada: o valor sempre; o percentual só no modo `percentual`. */
export interface LinhaDoRateio extends DestinoDoRateio {
  readonly valor: Dinheiro;
  readonly percentual: Percentual | null;
}

/**
 * Rateio do título entre categorias e centros de custo (D50 b, RN-06, D23). Um modo por título.
 * Imutável; nasce fechado: a soma das linhas é o total e cada linha é > 0. Recusas (422):
 * `rateio_nao_fecha`, `rateio_linha_sem_valor`, `rateio_linha_repetida`.
 */
export class Rateio {
  private constructor(
    readonly modo: ModoDoRateio,
    readonly linhas: readonly LinhaDoRateio[],
  ) {}

  /**
   * Percentuais > 0 que somam exatamente 100,0000%. Linhas 1..n−1 arredondam meio-para-par; a
   * última leva o resto (100 · 66,6667 / 33,3333 → 67 · 33). Linha que dá ≤ 0 → recusa.
   */
  static porPercentual(total: Dinheiro, linhas: readonly LinhaPorPercentual[]): Rateio {
    Rateio.exigirDestinos(linhas);
    if (linhas.some((linha) => linha.percentual.ehZero())) Rateio.recusar('rateio_linha_sem_valor');
    const soma = linhas.reduce((acumulado, linha) => acumulado + linha.percentual.unidades, ZERO);
    if (soma !== UNIDADES_POR_CEM_POR_CENTO) Rateio.recusar('rateio_nao_fecha');
    const valores = linhas.slice(0, -1).map((linha) => total.multiplicar(linha.percentual));
    const ultima = total.subtrair(Rateio.somar(valores));
    const calculadas = linhas.map((linha, indice) => ({ ...linha, valor: valores[indice] ?? ultima }));
    return Rateio.montar('percentual', calculadas);
  }

  /** Valores > 0 que somam exatamente o total; sem percentual. */
  static porValor(total: Dinheiro, linhas: readonly LinhaPorValor[]): Rateio {
    Rateio.exigirDestinos(linhas);
    const rateio = Rateio.montar(
      'valor',
      linhas.map((linha) => ({ ...linha, percentual: null })),
    );
    if (!rateio.fecha(total)) Rateio.recusar('rateio_nao_fecha');
    return rateio;
  }

  /** Partes iguais por valor (D21): base truncada, a última leva o resto (10 em 3 → 3 · 3 · 4). */
  static emPartesIguais(total: Dinheiro, destinos: readonly DestinoDoRateio[]): Rateio {
    Rateio.exigirDestinos(destinos);
    const valores = total.distribuir(destinos.length);
    const linhas = destinos.map((destino, indice) => ({ ...destino, valor: valores[indice] ?? total }));
    return Rateio.porValor(total, linhas);
  }

  /** Soma das linhas. */
  total(): Dinheiro {
    return Rateio.somar(this.linhas.map((linha) => linha.valor));
  }

  /** A soma das linhas é exatamente `total` (ex.: conferir depois de editar o valor do título). */
  fecha(total: Dinheiro): boolean {
    return this.total().igual(total);
  }

  private static montar(modo: ModoDoRateio, linhas: readonly LinhaDoRateio[]): Rateio {
    if (linhas.some((linha) => !linha.valor.maiorQue(Dinheiro.zero()))) {
      Rateio.recusar('rateio_linha_sem_valor');
    }
    return new Rateio(modo, linhas);
  }

  /** Quantidade 1..100 (erro de programação fora disso) e par categoria + centro sem repetir. */
  private static exigirDestinos(destinos: readonly DestinoDoRateio[]): void {
    if (destinos.length < 1 || destinos.length > MAXIMO_DE_LINHAS_DO_RATEIO) {
      throw new Error(`Rateio: de 1 a ${String(MAXIMO_DE_LINHAS_DO_RATEIO)} linhas.`);
    }
    const chaves = new Set(
      destinos.map((destino) => `${destino.categoriaId}|${destino.centroDeCustoId ?? ''}`),
    );
    if (chaves.size !== destinos.length) Rateio.recusar('rateio_linha_repetida');
  }

  private static somar(valores: readonly Dinheiro[]): Dinheiro {
    return valores.reduce((soma, valor) => soma.somar(valor), Dinheiro.zero());
  }

  private static recusar(codigo: string): never {
    throw new ErroRegra(codigo);
  }
}
