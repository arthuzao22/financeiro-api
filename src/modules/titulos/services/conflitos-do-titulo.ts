import type { Logger } from '../../../infra/logger.js';
import { mensagemDaRecusa } from '../../../infra/sqlstate/recusa-de-permissao.js';
import { mensagemDaExclusao } from '../../../infra/sqlstate/violacao-de-exclusao.js';
import { restricaoDaUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import { ErroConflito } from '../../../shared/errors/index.js';

/** O índice único que o banco recusou → o 409 do título. */
const CONFLITO_POR_RESTRICAO: ReadonlyMap<string, string> = new Map([
  // RN-07a: a mesma linha digitável num título não cancelado (corrida entre criações e edições).
  ['titulos_linha_digitavel_uk', 'linha_digitavel_duplicada'],
  // D58 (h): duas primeiras notas do mesmo título (o título em fila já evita; defesa em profundidade).
  ['notas_fiscais_titulo_uk', 'estado_alterado'],
  // D58 (b): o mesmo arquivo duas vezes entre os anexos ativos (idem).
  ['titulo_anexos_ativo_uk', 'anexo_ja_vinculado'],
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

/** Outro pedido mexeu no título entre a leitura e a gravação: 409 sem detalhes (D54). */
const estadoAlterado = (): ErroConflito => new ErroConflito('estado_alterado');

/**
 * Os textos dos gatilhos de proteção que só recusam a edição quando o título ou a parcela mudou
 * entre a leitura e a gravação (funções `titulos_proteger`, `parcelas_proteger` e
 * `titulo_rateios_proteger`, migrations `titulos_protecoes`, `titulos_campos_protegidos` e
 * `titulos_sob_baixa`). Todo outro 42501 (RLS, GRANT, parcela que nasce errada) é defeito nosso e
 * sobe como erro interno. Um teste de integração confere que cada texto existe nas funções do banco.
 */
export const RECUSAS_POR_CORRIDA: ReadonlySet<string> = new Set([
  'titulos: título cancelado não muda',
  'titulos: valor_total só muda em título que aceita edição',
  'titulos: pessoa_id e linha_digitavel só mudam em título que aceita edição',
  'parcelas: o título não aceita parcela nova',
  'parcelas: parcela cancelada não muda',
  'parcelas: valor, vencimento, número e encargos só mudam em título que aceita edição',
  'titulo_rateios: o título não aceita edição do rateio',
]);

/** O texto da recusa do banco que é corrida, ou `null` (outro erro). */
function recusaPorCorrida(erro: unknown): string | null {
  const mensagem = mensagemDaRecusa(erro);
  if (mensagem !== null && RECUSAS_POR_CORRIDA.has(mensagem)) return mensagem;
  return mensagemDaExclusao(erro);
}

/** O título que se grava e onde fica o aviso da recusa. */
export interface GravacaoDoTitulo {
  readonly logger: Pick<Logger, 'warn'>;
  readonly tituloId: string;
}

/**
 * A gravação da edição (D54): 23P01 (`parcelas_numero_ativo_ex`, números das ativas) e o 42501 dos
 * gatilhos de proteção (o título deixou de aceitar edição, ex.: baixa no meio) viram 409
 * `estado_alterado` sem detalhes. Os outros erros, inclusive o 42501 de RLS ou GRANT, passam como
 * vieram. A recusa traduzida deixa um aviso no log, só com o id do título e o texto do banco (sem dado
 * pessoal): o 409 esconderia um defeito nosso que caísse na mesma mensagem.
 */
export async function gravandoSemCorrida<T>(
  { logger, tituloId }: GravacaoDoTitulo,
  escrita: () => Promise<T>,
): Promise<T> {
  try {
    return await escrita();
  } catch (erro) {
    const recusa = recusaPorCorrida(erro);
    if (recusa === null) throw erro;
    logger.warn({ tituloId, recusa }, 'gravação do título recusada pelo banco: 409 estado_alterado');
    throw estadoAlterado();
  }
}
