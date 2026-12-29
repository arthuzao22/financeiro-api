import { restricaoDaUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import { ErroConflito } from '../../../shared/errors/index.js';

/** O nome repetido entre os ativos (`mapeamentos_csv_nome_uk`) vira 409; o resto passa como veio. */
export async function traduzindoConflitosDoMapeamento<T>(escrita: () => Promise<T>): Promise<T> {
  try {
    return await escrita();
  } catch (erro) {
    if (restricaoDaUnicidade(erro) !== 'mapeamentos_csv_nome_uk') throw erro;
    throw new ErroConflito('mapeamento_csv_nome_existente');
  }
}
