/** Dígitos verificadores da FEBRABAN (boleto bancário e arrecadação), em inteiros. */

const BASE = 10;
const MODULO_ONZE = 11;
const PESO_MINIMO = 2;
const PESOS_DO_MODULO_ONZE = 8;
const PESO_DOBRADO = 2;
const DV_BANCARIO_SUBSTITUTO = 1;
const RESTO_MAXIMO_SEM_DV = 1;

/** Uma função de DV: recebe só os dígitos e devolve o dígito (0 a 9). */
export type CalculoDeDv = (digitos: string) => number;

function algarismos(digitos: string): number[] {
  return Array.from({ length: digitos.length }, (_, indice) =>
    Number(digitos.charAt(digitos.length - 1 - indice)),
  );
}

/** Pesos 2, 1, 2, 1... da direita; produto ≥ 10 soma os algarismos; DV = (10 − soma mód 10) mód 10. */
export const modulo10: CalculoDeDv = (digitos) => {
  const soma = algarismos(digitos).reduce((total, algarismo, indice) => {
    const produto = algarismo * (indice % PESO_DOBRADO === 0 ? PESO_DOBRADO : 1);
    return total + Math.floor(produto / BASE) + (produto % BASE);
  }, 0);
  return (BASE - (soma % BASE)) % BASE;
};

/** Pesos 2 a 9 da direita, em ciclo; devolve o resto da soma por 11. */
function restoDoModulo11(digitos: string): number {
  const soma = algarismos(digitos).reduce(
    (total, algarismo, indice) => total + algarismo * (PESO_MINIMO + (indice % PESOS_DO_MODULO_ONZE)),
    0,
  );
  return soma % MODULO_ONZE;
}

/** DV geral do boleto bancário: 11 − resto; 0, 10 e 11 viram 1. */
export const modulo11Bancario: CalculoDeDv = (digitos) => {
  const dv = MODULO_ONZE - restoDoModulo11(digitos);
  return dv >= BASE || dv === 0 ? DV_BANCARIO_SUBSTITUTO : dv;
};

/** DV da arrecadação em módulo 11: resto 0 ou 1 → 0; senão 11 − resto. */
export const modulo11Arrecadacao: CalculoDeDv = (digitos) => {
  const resto = restoDoModulo11(digitos);
  return resto <= RESTO_MAXIMO_SEM_DV ? 0 : MODULO_ONZE - resto;
};

/** O dígito informado `dv` confere com o cálculo sobre `digitos`. */
export function dvConfere(calculo: CalculoDeDv, digitos: string, dv: string): boolean {
  return String(calculo(digitos)) === dv;
}
