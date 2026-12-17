import { ErroValidacao } from '../../shared/errors/index.js';
import { absoluto, dividirMeioParaPar } from './aritmetica.js';
import { textoDoNumeric, type ValorNumeric } from './numeric.js';
import { UNIDADES_POR_CEM_POR_CENTO, type Percentual } from './percentual.js';

const CODIGO_ERRO = 'dinheiro_invalido';
const CASAS_DECIMAIS = 2;
const CENTAVOS_POR_REAL = 100n;
const ZERO = 0n;
const UM = 1n;

/** Teto técnico do `distribuir` (memória). O limite de negócio de parcelas/linhas vem na S4. */
export const MAXIMO_PARTES = 1000;

/**
 * Entrada da API (RN-06): string decimal sem sinal, com ponto, até 13 dígitos inteiros e no máximo
 * 2 casas ("1234.56", "0.01", "9999999999999.99"). Mais de 2 casas é recusado, nunca arredondado.
 */
export const FORMATO_DINHEIRO = /^(0|[1-9]\d{0,12})(\.\d{1,2})?$/;

/** Mesmo formato, aceitando `-` na frente (ex.: saldo inicial de conta). */
export const FORMATO_DINHEIRO_COM_SINAL = /^-?(0|[1-9]\d{0,12})(\.\d{1,2})?$/;

/**
 * Valor monetário em centavos inteiros (`bigint`). Imutável. Pode ser negativo internamente
 * (saldo, diferença); a entrada da API sem sinal fica a cargo de `deTexto`.
 * Nunca usa ponto flutuante: nem para guardar, nem para multiplicar.
 */
export class Dinheiro {
  private constructor(readonly centavos: bigint) {}

  static zero(): Dinheiro {
    return new Dinheiro(ZERO);
  }

  static deCentavos(centavos: bigint): Dinheiro {
    return new Dinheiro(centavos);
  }

  /** Entrada sem sinal (formato `FORMATO_DINHEIRO`). */
  static deTexto(valor: string): Dinheiro {
    if (!FORMATO_DINHEIRO.test(valor)) throw new ErroValidacao(CODIGO_ERRO);
    return Dinheiro.converter(valor);
  }

  /** Entrada com sinal opcional (formato `FORMATO_DINHEIRO_COM_SINAL`). "-0.00" vira zero. */
  static deTextoComSinal(valor: string): Dinheiro {
    if (!FORMATO_DINHEIRO_COM_SINAL.test(valor)) throw new ErroValidacao(CODIGO_ERRO);
    return Dinheiro.converter(valor);
  }

  /**
   * Valor de coluna `numeric(15,2)` lido do banco (o Decimal do Prisma), por `toFixed(2)`, nunca
   * `toNumber()`. Não aceita `number`. Mais de 2 casas, infinito ou fora da faixa da coluna é erro
   * do servidor (`Error`, 500).
   */
  static deNumeric(valor: ValorNumeric): Dinheiro {
    const texto = textoDoNumeric(valor, CASAS_DECIMAIS);
    if (!FORMATO_DINHEIRO_COM_SINAL.test(texto)) throw new Error('Valor numeric fora de numeric(15,2).');
    return Dinheiro.converter(texto);
  }

  private static converter(valor: string): Dinheiro {
    const negativo = valor.startsWith('-');
    const [inteiro = '0', fracao = ''] = (negativo ? valor.slice(1) : valor).split('.');
    const centavos = BigInt(inteiro) * CENTAVOS_POR_REAL + BigInt(fracao.padEnd(CASAS_DECIMAIS, '0'));
    return new Dinheiro(negativo ? -centavos : centavos);
  }

  somar(outro: Dinheiro): Dinheiro {
    return new Dinheiro(this.centavos + outro.centavos);
  }

  subtrair(outro: Dinheiro): Dinheiro {
    return new Dinheiro(this.centavos - outro.centavos);
  }

  /** Aplica o percentual arredondando uma única vez pela regra bancária (half-even), em bigint. */
  multiplicar(percentual: Percentual): Dinheiro {
    return new Dinheiro(dividirMeioParaPar(this.centavos * percentual.unidades, UNIDADES_POR_CEM_POR_CENTO));
  }

  /**
   * Aplica o percentual na fração `dias / diasDoPeriodo` (juros simples pró-rata, D50 c) com UMA
   * rodada de arredondamento meio-para-par: centavos × unidades × dias ÷ (1.000.000 × diasDoPeriodo).
   * 1% ao mês por 1 dia sobre 33333 = 11; sobre 4500 = 2 (1,5 vai ao par).
   *
   * `dias` inteiro ≥ 0 e `diasDoPeriodo` inteiro > 0 chegam já calculados pelo domínio: violação é
   * erro de programação (`Error`, 500).
   */
  aplicarProRata(percentual: Percentual, dias: number, diasDoPeriodo: number): Dinheiro {
    if (!Number.isSafeInteger(dias) || dias < 0) throw new Error('aplicarProRata: dias inválidos.');
    if (!Number.isSafeInteger(diasDoPeriodo) || diasDoPeriodo < 1) {
      throw new Error('aplicarProRata: período inválido.');
    }
    const numerador = this.centavos * percentual.unidades * BigInt(dias);
    return new Dinheiro(dividirMeioParaPar(numerador, UNIDADES_POR_CEM_POR_CENTO * BigInt(diasDoPeriodo)));
  }

  /**
   * Divide em `partes` (RN-06): cada parte recebe a divisão truncada e a última leva todo o resto.
   * 200 / 3 = [66, 66, 68]. A soma das partes é sempre o total.
   *
   * Lança `Error` simples (500) para `partes` fora de 1..MAXIMO_PARTES ou não inteiro e para valor
   * negativo: os dois chegam aqui já validados (schema sem sinal, limite de parcelas da regra),
   * então qualquer violação é erro de programação, não do cliente.
   */
  distribuir(partes: number): readonly Dinheiro[] {
    if (!Number.isSafeInteger(partes) || partes < 1 || partes > MAXIMO_PARTES) {
      throw new Error(`distribuir: partes deve ser inteiro de 1 a ${String(MAXIMO_PARTES)}.`);
    }
    if (this.ehNegativo()) throw new Error('distribuir: valor negativo.');
    const quantidade = BigInt(partes);
    const base = this.centavos / quantidade;
    const ultima = this.centavos - base * (quantidade - UM);
    const iguais = Array.from({ length: partes - 1 }, () => new Dinheiro(base));
    return [...iguais, new Dinheiro(ultima)];
  }

  ehZero(): boolean {
    return this.centavos === ZERO;
  }

  ehNegativo(): boolean {
    return this.centavos < ZERO;
  }

  igual(outro: Dinheiro): boolean {
    return this.centavos === outro.centavos;
  }

  maiorQue(outro: Dinheiro): boolean {
    return this.centavos > outro.centavos;
  }

  menorQue(outro: Dinheiro): boolean {
    return this.centavos < outro.centavos;
  }

  maiorOuIgual(outro: Dinheiro): boolean {
    return this.centavos >= outro.centavos;
  }

  menorOuIgual(outro: Dinheiro): boolean {
    return this.centavos <= outro.centavos;
  }

  /** Formato do banco (numeric) e da API: "1234.56", "-0.01", "0.00". */
  paraDecimal(): string {
    const sinal = this.ehNegativo() ? '-' : '';
    const modulo = absoluto(this.centavos);
    const centavos = (modulo % CENTAVOS_POR_REAL).toString().padStart(CASAS_DECIMAIS, '0');
    return `${sinal}${(modulo / CENTAVOS_POR_REAL).toString()}.${centavos}`;
  }

  /** `JSON.stringify` e o logger não serializam bigint: saem como string decimal. */
  toJSON(): string {
    return this.paraDecimal();
  }

  toString(): string {
    return `R$ ${this.paraDecimal()}`;
  }
}
