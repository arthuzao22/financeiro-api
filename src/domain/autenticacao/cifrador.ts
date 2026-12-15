/**
 * Cifra autenticada de segredos guardados no banco (ex.: o segredo TOTP do 2FA). A AAD amarra o
 * texto cifrado ao dono (ex.: `usuario_id`): o mesmo texto copiado para outra linha não decifra.
 */
export interface Cifrador {
  cifrar(texto: string, aad: string): string;
  /** Lança `ErroDeDecifragem` (sem detalhe) se o texto foi alterado, a AAD não bate ou a chave não serve. */
  decifrar(cifrado: string, aad: string): string;
}
