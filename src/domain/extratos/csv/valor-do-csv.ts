import { Dinheiro } from '../../valores/dinheiro.js';
import type { ValorLido } from '../valor-do-extrato.js';

/** As colunas de cada forma de escrever o valor. */
interface ColunasPorModo {
  /** Uma coluna, com o sinal no próprio valor. */
  readonly com_sinal: { readonly coluna: string };
  /** O valor numa coluna e `D` ou `C` em outra. */
  readonly com_dc: { readonly coluna: string; readonly colunaDaLetra: string };
  /** Uma coluna para as saídas e outra para as entradas. */
  readonly debito_credito: { readonly colunaDeDebito: string; readonly colunaDeCredito: string };
}

export type NomeDoModo = keyof ColunasPorModo;
export type ModoDoValor<N extends NomeDoModo = NomeDoModo> = {
  [M in N]: { readonly modo: M } & ColunasPorModo[M];
}[N];

/** O texto da célula da linha atual naquela coluna. */
export type Celula = (coluna: string) => string;

/** Lê o texto de uma célula de valor, já com as regras do mapeamento. */
export type LeitorDeValor = (texto: string) => ValorLido;

export interface FormaDoValor {
  readonly colunas: readonly string[];
  /** As que dizem se a linha tem valor. */
  readonly colunasDeValor: readonly string[];
  ler(celula: Celula, lerValor: LeitorDeValor): ValorLido;
}

const negar = (valor: Dinheiro): Dinheiro => Dinheiro.zero().subtrair(valor);
/** Débito é sempre saída, com ou sem `-`. */
const comoSaida = (valor: Dinheiro): Dinheiro => (valor.ehNegativo() ? valor : negar(valor));

const PELA_LETRA: ReadonlyMap<string, (valor: Dinheiro) => ValorLido> = new Map([
  ['D', comoSaida],
  ['C', (valor: Dinheiro): ValorLido => (valor.ehNegativo() ? 'sinal_contraditorio' : valor)],
]);

function debitoOuCredito(debito: ValorLido, credito: ValorLido): ValorLido {
  if (typeof debito === 'string') return debito;
  if (typeof credito === 'string') return credito;
  if (credito.ehNegativo()) return 'sinal_contraditorio';
  if (debito.ehZero()) return credito;
  return credito.ehZero() ? comoSaida(debito) : 'debito_e_credito';
}

const FORMAS: { readonly [N in NomeDoModo]: (modo: ModoDoValor<N>) => FormaDoValor } = {
  com_sinal: ({ coluna }) => ({
    colunas: [coluna],
    colunasDeValor: [coluna],
    ler: (celula, lerValor) => lerValor(celula(coluna)),
  }),
  com_dc: ({ coluna, colunaDaLetra }) => ({
    colunas: [coluna, colunaDaLetra],
    colunasDeValor: [coluna],
    ler: (celula, lerValor) => {
      const valor = lerValor(celula(coluna));
      if (typeof valor === 'string') return valor;
      return PELA_LETRA.get(celula(colunaDaLetra).toUpperCase())?.(valor) ?? 'valor_sem_sinal';
    },
  }),
  debito_credito: ({ colunaDeDebito, colunaDeCredito }) => ({
    colunas: [colunaDeDebito, colunaDeCredito],
    colunasDeValor: [colunaDeDebito, colunaDeCredito],
    ler: (celula, lerValor) => {
      const lerOuZero = (coluna: string): ValorLido =>
        celula(coluna) === '' ? Dinheiro.zero() : lerValor(celula(coluna));
      return debitoOuCredito(lerOuZero(colunaDeDebito), lerOuZero(colunaDeCredito));
    },
  }),
};

export function formaDoValor<N extends NomeDoModo>(modo: ModoDoValor<N>): FormaDoValor {
  return FORMAS[modo.modo](modo);
}
