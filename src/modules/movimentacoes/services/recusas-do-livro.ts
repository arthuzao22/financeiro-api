import type { Logger } from '../../../infra/logger.js';
import { mensagemDaRecusa } from '../../../infra/sqlstate/recusa-de-permissao.js';
import { mensagemDaChecagem } from '../../../infra/sqlstate/violacao-de-checagem.js';
import { restricaoDaUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import { ErroConflito, ErroRegra, type AppError } from '../../../shared/errors/index.js';

type Traducoes = ReadonlyMap<string, () => AppError>;

/** 42501 dos gatilhos, pelo texto exato: o mesmo código também é falha de RLS ou de GRANT (defeito nosso). */
export const RECUSAS_DO_LIVRO: Traducoes = new Map<string, () => AppError>([
  ['movimentacoes: conta inativa não recebe movimentação', () => new ErroRegra('conta_inativa')],
  ['parcelas: valor_baixado só aumenta com o título aberto', () => new ErroConflito('estado_alterado')],
  [
    'movimentacoes: movimentação conciliada não se estorna; desfaça a conciliação antes',
    () => new ErroRegra('movimentacao_conciliada'),
  ],
]);

/** 23514 imediato. As conferências adiadas, também 23514, ficam de fora: são defeito nosso (500). */
export const CHECAGENS_DO_LIVRO: Traducoes = new Map([
  [
    'movimentacoes: data efetiva anterior ao saldo inicial da conta',
    () => new ErroRegra('movimentacao_antes_do_corte'),
  ],
]);

/**
 * A mesma baixa outra vez: não é corrida nem defeito, então não deixa aviso. O comprovante repetido o service
 * já recusa com o título travado; aqui é defesa.
 */
export const REPETIDOS_DO_LIVRO: Traducoes = new Map([
  ['movimentacoes_chave_idempotencia_uk', () => new ErroConflito('baixa_ja_registrada')],
  ['titulo_anexos_ativo_uk', () => new ErroConflito('anexo_ja_vinculado')],
]);

/**
 * O mesmo no estorno: o service já conferiu os dois com os títulos travados; aqui é defesa, sem `detalhes`.
 */
export const REPETIDOS_DO_ESTORNO: Traducoes = new Map([
  ['movimentacoes_estorno_de_uk', () => new ErroConflito('estorno_existente')],
  ['movimentacoes_chave_idempotencia_uk', () => new ErroConflito('idempotencia_conflito')],
]);

/** O mesmo na transferência, na tarifa, no rendimento e no ajuste: a chave já gravou outro pedido. */
export const REPETIDOS_DAS_AVULSAS: Traducoes = new Map([
  ['movimentacoes_chave_idempotencia_uk', () => new ErroConflito('idempotencia_conflito')],
]);

export interface ContextoDaTraducao {
  readonly logger: Pick<Logger, 'warn'>;
  /** O que cada restrição de unicidade quer dizer nesta gravação. */
  readonly repetidos: Traducoes;
  /** O que o pedido traz, para o log: o banco não diz qual dos títulos ou das contas recusou. */
  readonly alvo:
    | { readonly tituloIds: readonly string[] }
    | { readonly movimentacaoId: string }
    | { readonly extratoLinhaId: string }
    | { readonly contaIds: readonly string[] };
}

function traduzir(chave: string | null, traducoes: Traducoes): AppError | null {
  return chave === null ? null : (traducoes.get(chave)?.() ?? null);
}

function recusaDoGatilho(erro: unknown): AppError | null {
  return (
    traduzir(mensagemDaRecusa(erro), RECUSAS_DO_LIVRO) ??
    traduzir(mensagemDaChecagem(erro), CHECAGENS_DO_LIVRO)
  );
}

/**
 * Roda a gravação da baixa, da avulsa ou do estorno e troca as recusas imediatas do banco pelo erro da rota
 * (`docs/02` §7). O service já conferiu tudo com as travas: recusa de gatilho aqui é corrida ou conferência
 * que faltou, e deixa aviso no log. O resto passa como veio (500).
 */
export async function traduzindoRecusasDoLivro<T>(
  { logger, repetidos, alvo }: ContextoDaTraducao,
  gravacao: () => Promise<T>,
): Promise<T> {
  try {
    return await gravacao();
  } catch (erro) {
    const doGatilho = recusaDoGatilho(erro);
    if (doGatilho === null) throw traduzir(restricaoDaUnicidade(erro), repetidos) ?? erro;
    const recusa = mensagemDaRecusa(erro) ?? mensagemDaChecagem(erro);
    logger.warn({ ...alvo, recusa, codigo: doGatilho.codigo }, 'lançamento recusado pelo banco');
    throw doGatilho;
  }
}
