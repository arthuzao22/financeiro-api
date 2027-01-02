import { resumoDoErro } from '../../../infra/observabilidade/assinatura-do-erro.js';

const LIMITE_DO_RESUMO = 300;

/**
 * A falha como sai do job e da tarefa: só o nome e o código do erro original. A mensagem dele, que num erro do
 * Postgres traz a linha com descrição e valor, não pode ir ao log, ao rastreador nem ao pg-boss. Sem `cause`.
 */
export class FalhaDaGeracao extends Error {
  override readonly name = 'FalhaDaGeracao';

  constructor(job: string, erro: unknown) {
    super(`${job}: ${resumoDoErro(erro, LIMITE_DO_RESUMO)}`);
  }
}
