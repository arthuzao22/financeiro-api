import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import {
  recusarLinha,
  type DadosDaLinha,
  type LeitorDeLinha,
  type TipoDeLinhaDigitavel,
} from './dados-da-linha.js';
import { linhaDoCodigoDeBarras } from './codigo-de-barras.js';
import { leitorBancario } from './leitor-bancario.js';
import { leitorDeArrecadacao } from './leitor-de-arrecadacao.js';

const SEPARADORES = /[\s.-]/g;
const SO_DIGITOS = /^\d+$/;
const TAMANHO_BANCARIO = 47;
const TAMANHO_ARRECADACAO = 48;

/**
 * O leiaute pelo tamanho (D50 d). O código de barras de 44 dígitos já chega aqui convertido na linha
 * (`digitosDe`, D59 a).
 */
const LEITORES: ReadonlyMap<number, LeitorDeLinha> = new Map([
  [TAMANHO_BANCARIO, leitorBancario],
  [TAMANHO_ARRECADACAO, leitorDeArrecadacao],
]);

/**
 * Linha digitável de boleto (D50 d). Imutável; nasce válida. A forma canônica (`digitos`) é só
 * dígitos, sem espaços, pontos e hífens, sempre com 47 ou 48 (o código de barras vira linha,
 * D59 a). Qualquer falha → 422 `linha_digitavel_invalida` com `detalhes.motivo` (sem repetir a
 * linha).
 */
export class LinhaDigitavel {
  private constructor(
    readonly digitos: string,
    private readonly dados: DadosDaLinha,
  ) {}

  /**
   * A forma canônica do texto (sem espaços, pontos e hífens; o código de barras de 44 dígitos vira a
   * linha de 47 ou 48, D59 a), sem conferir nada; só calcula os DVs dos campos ou blocos. Serve para
   * saber se a linha pedida é a mesma já gravada (D54 i) antes de ler de novo. Idempotente.
   */
  static digitosDe(texto: string): string {
    return linhaDoCodigoDeBarras(texto.replace(SEPARADORES, ''));
  }

  /** `hoje` (no fuso da empresa) escolhe o ciclo do fator de vencimento. */
  static ler(texto: string, hoje: DataDeNegocio): LinhaDigitavel {
    const digitos = LinhaDigitavel.digitosDe(texto);
    if (!SO_DIGITOS.test(digitos)) return recusarLinha('caracteres');
    const leitor = LEITORES.get(digitos.length);
    if (leitor === undefined) return recusarLinha('tamanho');
    return new LinhaDigitavel(digitos, leitor.ler(digitos, hoje));
  }

  get tipo(): TipoDeLinhaDigitavel {
    return this.dados.tipo;
  }

  get banco(): string | null {
    return this.dados.banco;
  }

  get valor(): Dinheiro | null {
    return this.dados.valor;
  }

  get vencimento(): DataDeNegocio | null {
    return this.dados.vencimento;
  }

  toString(): string {
    return this.digitos;
  }
}
