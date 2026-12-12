/**
 * Forma mínima de um valor `numeric` lido do banco (o `Decimal` do Prisma a satisfaz), sem importar
 * o Prisma no domínio. `number` NÃO satisfaz (não tem `isFinite()` nem `decimalPlaces()` como
 * métodos): ponto flutuante nunca vira dinheiro.
 */
export interface ValorNumeric {
  toFixed(casas: number): string;
  isFinite(): boolean;
  decimalPlaces(): number;
}

/**
 * Texto com exatamente `casas` decimais. O valor veio do banco: infinito ou mais casas que a coluna
 * é erro do servidor (500), nunca do cliente, por isso `Error` simples e não `ErroValidacao`.
 */
export function textoDoNumeric(valor: ValorNumeric, casas: number): string {
  if (!valor.isFinite()) throw new Error('Valor numeric não finito vindo do banco.');
  if (valor.decimalPlaces() > casas) {
    throw new Error(`Valor numeric com mais de ${String(casas)} casas vindo do banco.`);
  }
  return valor.toFixed(casas);
}
