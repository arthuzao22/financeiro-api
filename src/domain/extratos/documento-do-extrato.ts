/** Número do documento; vazio ou só com zeros é como não ter. */
export function documentoDoExtrato(texto: string): string | null {
  return /^0*$/.test(texto) ? null : texto;
}
