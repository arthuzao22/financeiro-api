import { mensagemDaRecusa } from '../../../infra/sqlstate/recusa-de-permissao.js';
import { restricaoDaUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import { type AppError, ErroConflito, ErroRegra } from '../../../shared/errors/index.js';

type Traducoes = ReadonlyMap<string, () => AppError>;

const REPETIDOS: Traducoes = new Map([
  ['importacoes_extrato_aberta_uk', () => new ErroConflito('importacao_em_andamento')],
]);

/** 42501 dos gatilhos, pelo texto exato: o mesmo código também é falha de RLS ou de GRANT (defeito nosso). */
const RECUSAS: Traducoes = new Map<string, () => AppError>([
  [
    'importacoes_extrato: conta inativa ou caixa não importa extrato',
    () => new ErroRegra('conta_nao_aceita_extrato'),
  ],
  ['importacoes_extrato: a importação ainda não venceu', () => new ErroConflito('importacao_em_andamento')],
]);

const traduzir = (chave: string | null, traducoes: Traducoes): AppError | null =>
  chave === null ? null : (traducoes.get(chave)?.() ?? null);

/**
 * Troca as recusas do banco pelo erro da rota. O service já conferiu tudo com a conta travada: aqui é defesa,
 * sem `detalhes`. O resto passa como veio (500).
 */
export async function traduzindoRecusasDaImportacao<T>(gravacao: () => Promise<T>): Promise<T> {
  try {
    return await gravacao();
  } catch (erro) {
    throw (
      traduzir(restricaoDaUnicidade(erro), REPETIDOS) ?? traduzir(mensagemDaRecusa(erro), RECUSAS) ?? erro
    );
  }
}
