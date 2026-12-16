import { restricaoDaUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import { ErroConflito } from '../../../shared/errors/index.js';

/**
 * Rede de segurança: o índice único que o banco recusou → o 409 do centro de custo (D49 c). A
 * conferência sob a trava da árvore já pega o código repetido antes de gravar.
 */
const CONFLITO_POR_RESTRICAO: ReadonlyMap<string, string> = new Map([
  ['centros_custo_codigo_uk', 'centro_custo_codigo_existente'],
]);

/** O 409 do índice violado, ou `null` (outro erro, ou índice fora do mapa: segue como veio). */
export function conflitoDoCentroDeCusto(erro: unknown): ErroConflito | null {
  const restricao = restricaoDaUnicidade(erro);
  const codigo = restricao === null ? undefined : CONFLITO_POR_RESTRICAO.get(restricao);
  return codigo === undefined ? null : new ErroConflito(codigo);
}

/** Roda a transação e troca o 23505 conhecido pelo 409 (a transação já foi desfeita). */
export async function traduzindoConflitosDoCentro<T>(escrita: () => Promise<T>): Promise<T> {
  try {
    return await escrita();
  } catch (erro) {
    throw conflitoDoCentroDeCusto(erro) ?? erro;
  }
}
