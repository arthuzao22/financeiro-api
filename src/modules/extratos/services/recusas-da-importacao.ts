import { mensagemDaRecusa } from '../../../infra/sqlstate/recusa-de-permissao.js';
import { restricaoDaUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import { mensagemDaChecagem } from '../../../infra/sqlstate/violacao-de-checagem.js';
import { type AppError, ErroConflito, ErroRegra } from '../../../shared/errors/index.js';

type Traducoes = ReadonlyMap<string, () => AppError>;

/** A conta mudou desde a prévia: descarte e importe de novo. */
export const previaDesatualizada = (): ErroConflito => new ErroConflito('previa_desatualizada');

const REPETIDOS: Traducoes = new Map([
  ['importacoes_extrato_aberta_uk', () => new ErroConflito('importacao_em_andamento')],
  ['extrato_linhas_fitid_uk', previaDesatualizada],
  ['extrato_linhas_impressao_uk', previaDesatualizada],
]);

/** 23514 dos gatilhos do extrato, também pelo texto. */
const CHECAGENS: Traducoes = new Map([
  ['extrato_linhas: há linha anterior ao saldo inicial da conta', previaDesatualizada],
]);

/** 42501 dos gatilhos, pelo texto exato: o mesmo código também é falha de RLS ou de GRANT (defeito nosso). */
const RECUSAS: Traducoes = new Map<string, () => AppError>([
  [
    'importacoes_extrato: conta inativa ou caixa não importa extrato',
    () => new ErroRegra('conta_nao_aceita_extrato'),
  ],
  ['importacoes_extrato: a importação ainda não venceu', () => new ErroConflito('importacao_em_andamento')],
  ['importacoes_extrato: importação vencida não se confirma', () => new ErroRegra('importacao_expirada')],
  [
    'importacoes_extrato: há importação aberta na conta; descarte-a antes de desfazer',
    () => new ErroConflito('importacao_em_andamento'),
  ],
  [
    'extrato_linhas: linha conciliada não se anula; desfaça a conciliação antes',
    () => new ErroRegra('importacao_com_conciliacao'),
  ],
]);

const traduzir = (chave: string | null, traducoes: Traducoes): AppError | null =>
  chave === null ? null : (traducoes.get(chave)?.() ?? null);

/**
 * Troca as recusas do banco pelo erro da rota. O service já conferiu tudo com a conta travada: aqui é defesa,
 * sem `detalhes`. O resto passa como veio (500), inclusive o que só um defeito nosso provocaria, como a linha
 * diferente da prévia: traduzido, a pessoa repetiria sem fim e ninguém ficaria sabendo.
 */
export async function traduzindoRecusasDaImportacao<T>(gravacao: () => Promise<T>): Promise<T> {
  try {
    return await gravacao();
  } catch (erro) {
    throw (
      traduzir(restricaoDaUnicidade(erro), REPETIDOS) ??
      traduzir(mensagemDaChecagem(erro), CHECAGENS) ??
      traduzir(mensagemDaRecusa(erro), RECUSAS) ??
      erro
    );
  }
}
