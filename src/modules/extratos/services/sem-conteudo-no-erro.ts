import { ehErroDeBanco, resumoDoErro } from '../../../infra/observabilidade/assinatura-do-erro.js';
import { mensagemDaRecusa } from '../../../infra/sqlstate/recusa-de-permissao.js';
import { mensagemDaChecagem } from '../../../infra/sqlstate/violacao-de-checagem.js';

const LIMITE_DO_RESUMO = 200;

function semConteudo(erro: unknown): unknown {
  if (!ehErroDeBanco(erro)) return erro;
  const motivo = mensagemDaRecusa(erro) ?? mensagemDaChecagem(erro) ?? resumoDoErro(erro, LIMITE_DO_RESUMO);
  return new Error(`extratos: o banco não gravou a prévia (${motivo})`);
}

/**
 * O erro do Postgres traz a linha recusada (`Failing row contains (...)`), com a descrição do extrato, e o
 * agendador o põe inteiro no log. Aqui sobra só o código ou o nome da regra; o original não vai nem como causa.
 */
export async function semConteudoNoErro<T>(gravacao: () => Promise<T>): Promise<T> {
  return gravacao().catch((erro: unknown) => {
    throw semConteudo(erro);
  });
}
