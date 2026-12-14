/**
 * Recusa do seed (ambiente que não é local, variável faltando, senha fora da política). A mensagem
 * cita só nomes de variáveis, nunca valores: vai direto para o terminal.
 */
export class ErroDoSeed extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroDoSeed';
  }
}
