const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BITS_POR_CARACTERE = 5;
const BITS_POR_BYTE = 8;
const MASCARA_CARACTERE = 0b11111;
const MASCARA_BYTE = 0xff;

/** Base32 da RFC 4648 (§6), sem preenchimento `=`: o formato do segredo nos apps autenticadores. */
export class Base32 {
  static codificar(dados: Buffer): string {
    let saida = '';
    let acumulado = 0;
    let bits = 0;
    for (const byte of dados) {
      acumulado = (acumulado << BITS_POR_BYTE) | byte;
      bits += BITS_POR_BYTE;
      while (bits >= BITS_POR_CARACTERE) {
        bits -= BITS_POR_CARACTERE;
        saida += ALFABETO.charAt((acumulado >>> bits) & MASCARA_CARACTERE);
      }
    }
    if (bits > 0) saida += ALFABETO.charAt((acumulado << (BITS_POR_CARACTERE - bits)) & MASCARA_CARACTERE);
    return saida;
  }

  /** Aceita minúsculas e ignora o preenchimento final; lança se houver caractere fora do alfabeto. */
  static decodificar(texto: string): Buffer {
    const valores = Array.from(texto.toUpperCase().replace(/=+$/, ''), (caractere) =>
      Base32.valor(caractere),
    );
    const bytes: number[] = [];
    let acumulado = 0;
    let bits = 0;
    for (const valor of valores) {
      acumulado = (acumulado << BITS_POR_CARACTERE) | valor;
      bits += BITS_POR_CARACTERE;
      if (bits < BITS_POR_BYTE) continue;
      bits -= BITS_POR_BYTE;
      bytes.push((acumulado >>> bits) & MASCARA_BYTE);
    }
    return Buffer.from(bytes);
  }

  private static valor(caractere: string): number {
    const indice = ALFABETO.indexOf(caractere);
    if (indice < 0) throw new Error('Texto fora do alfabeto Base32.');
    return indice;
  }
}
