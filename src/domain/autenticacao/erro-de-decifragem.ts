/**
 * O texto cifrado não decifrou com nenhuma chave (alterado, AAD errada, formato inválido ou chave
 * trocada sem a anterior). A mensagem é fixa: nunca carrega o texto, a AAD nem a causa.
 */
export class ErroDeDecifragem extends Error {
  constructor() {
    super('Não foi possível decifrar o segredo.');
    this.name = 'ErroDeDecifragem';
  }
}
