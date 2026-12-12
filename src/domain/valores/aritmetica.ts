const ZERO = 0n;
const UM = 1n;
const DOIS = 2n;

/** Valor absoluto de um bigint. */
export function absoluto(valor: bigint): bigint {
  return valor < ZERO ? -valor : valor;
}

/**
 * Divide `numerador` por `divisor` (positivo) arredondando uma única vez pela regra bancária
 * (half-even): o meio exato vai para o vizinho par. Simétrico para negativos (-13,5 → -14).
 */
export function dividirMeioParaPar(numerador: bigint, divisor: bigint): bigint {
  if (divisor <= ZERO) throw new Error('dividirMeioParaPar: divisor deve ser positivo.');
  const modulo = absoluto(numerador);
  const quociente = modulo / divisor;
  const dobroDoResto = (modulo % divisor) * DOIS;
  const ehImpar = quociente % DOIS === UM;
  const sobe = dobroDoResto > divisor || (dobroDoResto === divisor && ehImpar);
  const arredondado = sobe ? quociente + UM : quociente;
  return numerador < ZERO ? -arredondado : arredondado;
}
