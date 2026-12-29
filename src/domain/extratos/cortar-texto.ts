/** Os primeiros `maximo` caracteres (code points, como o banco conta), sem partir um emoji ao meio. */
export function cortarTexto(texto: string, maximo: number): string {
  if (texto.length <= maximo) return texto;
  return Array.from(texto).slice(0, maximo).join('');
}
