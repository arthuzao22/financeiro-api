import { modulo10, modulo11Arrecadacao, type CalculoDeDv } from './digitos-verificadores.js';

/** Posição do identificador de valor (3º dígito) na linha e no código de barras da arrecadação. */
export const POSICAO_DO_IDENTIFICADOR = 2;

export interface IdentificadorDeArrecadacao {
  readonly calculo: CalculoDeDv;
  /** `true` quando o campo de valor é o valor efetivo; `false` quando é referência. */
  readonly valorEfetivo: boolean;
}

/** 3º dígito (D50 d): 6/7 → módulo 10; 8/9 → módulo 11; 6/8 trazem valor efetivo. */
export const IDENTIFICADORES_DE_ARRECADACAO: Readonly<Record<string, IdentificadorDeArrecadacao>> = {
  '6': { calculo: modulo10, valorEfetivo: true },
  '7': { calculo: modulo10, valorEfetivo: false },
  '8': { calculo: modulo11Arrecadacao, valorEfetivo: true },
  '9': { calculo: modulo11Arrecadacao, valorEfetivo: false },
};
