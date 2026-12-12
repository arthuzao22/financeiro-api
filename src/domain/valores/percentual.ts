import { ErroValidacao } from '../../shared/errors/index.js';
import { textoDoNumeric, type ValorNumeric } from './numeric.js';

const CODIGO_ERRO = 'percentual_invalido';
const CASAS_DECIMAIS = 4;
const ZERO = 0n;

/** Entrada da API: sem sinal, até 3 dígitos inteiros e 4 casas ("12.5", "0.0333", "999.9999"). */
export const FORMATO_PERCENTUAL = /^(0|[1-9]\d{0,2})(\.\d{1,4})?$/;

/** Escala interna: 1% = 10 000 unidades; 100% = 1 000 000 unidades. */
export const UNIDADES_POR_CEM_POR_CENTO = 1_000_000n;

/**
 * Percentual com 4 casas no ponto percentual, guardado em unidades inteiras (`bigint`). Imutável.
 * Não tem teto próprio além do formato: cada regra de negócio põe o seu limite.
 */
export class Percentual {
  private constructor(readonly unidades: bigint) {}

  static deTexto(valor: string): Percentual {
    if (!Percentual.ehValido(valor)) throw new ErroValidacao(CODIGO_ERRO);
    const [inteiro = '0', fracao = ''] = valor.split('.');
    return new Percentual(BigInt(`${inteiro}${fracao.padEnd(CASAS_DECIMAIS, '0')}`));
  }

  /**
   * Valor de coluna `numeric(7,4)` lido do banco (o Decimal do Prisma). Não aceita `number`. Mais de
   * 4 casas, infinito, negativo ou fora da faixa é erro do servidor (`Error`, 500).
   */
  static deNumeric(valor: ValorNumeric): Percentual {
    const texto = textoDoNumeric(valor, CASAS_DECIMAIS);
    if (!Percentual.ehValido(texto)) throw new Error('Valor numeric fora de numeric(7,4) sem sinal.');
    return Percentual.deTexto(texto);
  }

  static ehValido(valor: string): boolean {
    return FORMATO_PERCENTUAL.test(valor);
  }

  ehZero(): boolean {
    return this.unidades === ZERO;
  }

  igual(outro: Percentual): boolean {
    return this.unidades === outro.unidades;
  }

  maiorQue(outro: Percentual): boolean {
    return this.unidades > outro.unidades;
  }

  menorQue(outro: Percentual): boolean {
    return this.unidades < outro.unidades;
  }

  /** Formato do banco (numeric(7,4)) e da API: "12.5000". */
  paraDecimal(): string {
    const texto = this.unidades.toString().padStart(CASAS_DECIMAIS + 1, '0');
    return `${texto.slice(0, -CASAS_DECIMAIS)}.${texto.slice(-CASAS_DECIMAIS)}`;
  }

  toJSON(): string {
    return this.paraDecimal();
  }

  toString(): string {
    return `${this.paraDecimal()}%`;
  }
}
