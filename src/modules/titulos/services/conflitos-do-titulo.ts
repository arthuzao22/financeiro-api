import { restricaoDaUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import { ErroConflito } from '../../../shared/errors/index.js';

/** O índice único que o banco recusou → o 409 do título. */
const CONFLITO_POR_RESTRICAO: ReadonlyMap<string, string> = new Map([
  // RN-07a: a mesma linha digitável num título não cancelado (corrida entre duas criações).
  ['titulos_linha_digitavel_uk', 'linha_digitavel_duplicada'],
]);

/** O 409 do índice violado, ou `null` (outro erro: segue como veio). */
export function conflitoDoTitulo(erro: unknown): ErroConflito | null {
  const restricao = restricaoDaUnicidade(erro);
  const codigo = restricao === null ? undefined : CONFLITO_POR_RESTRICAO.get(restricao);
  return codigo === undefined ? null : new ErroConflito(codigo);
}

/** Roda a transação e troca o 23505 conhecido pelo 409 (a transação já foi desfeita). */
export async function traduzindoConflitosDoTitulo<T>(escrita: () => Promise<T>): Promise<T> {
  try {
    return await escrita();
  } catch (erro) {
    throw conflitoDoTitulo(erro) ?? erro;
  }
}
