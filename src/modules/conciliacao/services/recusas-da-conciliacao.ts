import { mensagemDaRecusa } from '../../../infra/sqlstate/recusa-de-permissao.js';
import { restricaoDaUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import { type AppError, ErroConflito, ErroRegra } from '../../../shared/errors/index.js';

type Traducoes = ReadonlyMap<string, () => AppError>;

const REPETIDOS: Traducoes = new Map([
  ['conciliacao_itens_linha_uk', () => new ErroConflito('linha_ja_conciliada')],
  ['conciliacao_itens_movimentacao_uk', () => new ErroConflito('movimentacao_ja_conciliada')],
]);

/** 42501 dos gatilhos, pelo texto exato: o mesmo código também é falha de RLS ou de GRANT (defeito nosso). */
const RECUSAS: Traducoes = new Map([
  ['conciliacoes: conta inativa não se concilia', () => new ErroRegra('conta_inativa')],
  ['conciliacoes: linha de extrato anulada não se concilia', () => new ErroRegra('extrato_linha_anulada')],
]);

const traduzir = (chave: string | null, traducoes: Traducoes): AppError | null =>
  chave === null ? null : (traducoes.get(chave)?.() ?? null);

/**
 * Troca as recusas do banco pelo erro da rota. O service já conferiu tudo com a conta travada: aqui é defesa,
 * sem `detalhes`. O resto passa como veio (500), inclusive a soma diferente, que só um defeito nosso traria.
 */
export async function traduzindoRecusasDaConciliacao<T>(gravacao: () => Promise<T>): Promise<T> {
  try {
    return await gravacao();
  } catch (erro) {
    throw (
      traduzir(restricaoDaUnicidade(erro), REPETIDOS) ?? traduzir(mensagemDaRecusa(erro), RECUSAS) ?? erro
    );
  }
}
