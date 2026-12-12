export type DetalhesErro = Readonly<Record<string, unknown>>;

/**
 * Base de todos os erros esperados da aplicação.
 * O middleware de erros converte qualquer AppError na resposta padronizada.
 */
export abstract class AppError extends Error {
  abstract readonly status: number;

  constructor(
    readonly codigo: string,
    mensagem: string,
    readonly detalhes: DetalhesErro = {},
  ) {
    super(mensagem);
    this.name = new.target.name;
  }
}
