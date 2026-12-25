import { Dinheiro } from '../valores/dinheiro.js';

/** O valor do título (D54 d): a soma das parcelas não canceladas, sem multa, juros nem desconto. */
export function valorDasParcelas(naoCanceladas: readonly { readonly valor: Dinheiro }[]): Dinheiro {
  return naoCanceladas.reduce((total, { valor }) => total.somar(valor), Dinheiro.zero());
}
