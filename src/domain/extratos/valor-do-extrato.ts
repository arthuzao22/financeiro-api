import { Dinheiro } from '../valores/dinheiro.js';
import type { CodigoDeErroDeLinha } from './leitor-de-extrato.js';

export type ValorLido = Dinheiro | CodigoDeErroDeLinha;
export type SeparadorDecimal = 'virgula' | 'ponto';

/** Bem acima do maior valor escrito com moeda, sinal e milhar; protege as expressões abaixo. */
const MAXIMO_DE_CARACTERES = 60;
/** 9.999.999.999.999,99 é o maior `numeric(15,2)` (D22). */
const MAXIMO_DE_INTEIROS = 13;

const OFX_COM_SINAL = /^([-+]?)([\d.,]+)$/;
const OFX_SEM_MILHAR = /^(\d+)(?:[.,](\d{1,2}))?$/;
/** Milhar com ponto e decimal com vírgula não é ambíguo; `1.234` sozinho é. Milhar não começa em zero. */
const OFX_COM_MILHAR = /^([1-9]\d{0,2}(?:\.\d{3})+),(\d{1,2})$/;

/** Sinal ou parêntese, moeda, sinal ou parêntese, número, sinal ou parêntese. */
const CSV_COM_SINAL = /^([-+(]?)\s*(?:R\$)?\s*([-+(]?)\s*([\d.,]+)\s*([-+)]?)$/;
const CSV_NUMERO: Readonly<Record<SeparadorDecimal, RegExp>> = {
  virgula: /^(\d+|[1-9]\d{0,2}(?:\.\d{3})+)(?:,(\d{1,2}))?$/,
  ponto: /^(\d+|[1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d{1,2}))?$/,
};

/** Os sinais achados, juntos. Qualquer outra combinação (`--`, `(` sem fechar) é erro. */
const EH_NEGATIVO: ReadonlyMap<string, boolean> = new Map([
  ['', false],
  ['+', false],
  ['-', true],
  ['()', true],
]);

function montar(numero: RegExpExecArray | null, sinais: string): ValorLido {
  const negativo = EH_NEGATIVO.get(sinais);
  if (numero === null || negativo === undefined) return 'valor_invalido';
  const [, inteiro = '', centavos = ''] = numero;
  const digitos = inteiro.replace(/[.,]/g, '').replace(/^0+(?=\d)/, '');
  if (digitos.length > MAXIMO_DE_INTEIROS) return 'valor_fora_do_limite';
  return Dinheiro.deTextoComSinal(`${negativo ? '-' : ''}${digitos}.${centavos.padEnd(1, '0')}`);
}

/** `TRNAMT` e `BALAMT`: ponto ou vírgula, até 2 casas. `1.234` pode ser 1,23 ou 1.234,00: recusado. */
export function valorDoOfx(texto: string): ValorLido {
  if (texto.length > MAXIMO_DE_CARACTERES) return 'valor_invalido';
  const [, sinal = '', numero = ''] = OFX_COM_SINAL.exec(texto) ?? [];
  return montar(OFX_SEM_MILHAR.exec(numero) ?? OFX_COM_MILHAR.exec(numero), sinal);
}

/** Valor de célula: aceita `R$`, sinal antes ou depois, parênteses como negativo e milhar em grupos de 3. */
export function valorDoCsv(texto: string, decimal: SeparadorDecimal): ValorLido {
  const limpo = texto.trim();
  if (limpo.length > MAXIMO_DE_CARACTERES) return 'valor_invalido';
  const [, antes = '', meio = '', numero = '', depois = ''] = CSV_COM_SINAL.exec(limpo) ?? [];
  return montar(CSV_NUMERO[decimal].exec(numero), `${antes}${meio}${depois}`);
}
