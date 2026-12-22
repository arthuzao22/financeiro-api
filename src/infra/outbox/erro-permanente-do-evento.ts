/**
 * O evento nunca vai ser entregue, por mais que se tente (ex.: payload inválido): o despachante o tira da
 * fila na 1ª falha. O que um deploy ou uma nova tentativa pode resolver não é permanente.
 * `nome` vai ao `ultimo_erro` e ao alerta, e a mensagem ao log: nenhum dos dois leva conteúdo do payload.
 */
export class ErroPermanenteDoEvento extends Error {
  constructor(nome: string, mensagem: string) {
    super(mensagem);
    this.name = nome;
  }
}
