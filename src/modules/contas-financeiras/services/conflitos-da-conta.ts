import { restricaoDaUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import { ErroConflito } from '../../../shared/errors/index.js';

/** O índice único que o banco recusou → o 409 da conta (D48 g). */
const CONFLITO_POR_RESTRICAO: ReadonlyMap<string, string> = new Map([
  ['contas_financeiras_nome_uk', 'conta_nome_existente'],
  ['contas_financeiras_bancaria_uk', 'conta_bancaria_existente'],
]);

/** O 409 do índice violado, ou `null` (outro erro, ou índice fora do mapa: segue como veio). */
export function conflitoDaConta(erro: unknown): ErroConflito | null {
  const restricao = restricaoDaUnicidade(erro);
  const codigo = restricao === null ? undefined : CONFLITO_POR_RESTRICAO.get(restricao);
  return codigo === undefined ? null : new ErroConflito(codigo);
}

/** Roda a transação e troca o 23505 conhecido pelo 409 (a transação já foi desfeita). */
export async function traduzindoConflitosDaConta<T>(escrita: () => Promise<T>): Promise<T> {
  try {
    return await escrita();
  } catch (erro) {
    throw conflitoDaConta(erro) ?? erro;
  }
}
