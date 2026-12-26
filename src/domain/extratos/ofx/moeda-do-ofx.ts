const REAL = 'BRL';

/** `CURDEF` e `CURSYM`: o ZFlow só importa extrato em reais. */
export const ehReal = (moeda: string): boolean => moeda.toUpperCase() === REAL;
