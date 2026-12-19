import { mensagemDaChecagem } from '../../../infra/sqlstate/violacao-de-checagem.js';
import { restricaoDaUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import { ErroConflito, ErroRegra } from '../../../shared/errors/index.js';

/**
 * Rede de segurança: o índice único que o banco recusou → o 409 do plano de contas. A conferência
 * sob a trava da árvore já pega esses casos antes de gravar; este mapa só cobre o que escapar.
 * `categorias_funcao_uk` vira `estado_alterado` (a função foi mexida por outro pedido).
 */
const CONFLITO_POR_RESTRICAO: ReadonlyMap<string, string> = new Map([
  ['categorias_codigo_uk', 'categoria_codigo_existente'],
  ['linhas_dre_codigo_uk', 'linha_dre_codigo_existente'],
  ['linhas_dre_ordem_uk', 'linha_dre_ordem_existente'],
  ['categorias_funcao_uk', 'estado_alterado'],
]);

/** O 409 do índice violado, ou `null` (outro erro, ou índice fora do mapa: segue como veio). */
export function conflitoDoPlano(erro: unknown): ErroConflito | null {
  const restricao = restricaoDaUnicidade(erro);
  const codigo = restricao === null ? undefined : CONFLITO_POR_RESTRICAO.get(restricao);
  return codigo === undefined ? null : new ErroConflito(codigo);
}

/**
 * O texto do gatilho `categorias_em_uso` (rede de segurança da D56, P-36: natureza ou analítica de
 * categoria no rateio de título não cancelado), migration `categorias_em_uso`. O adapter-pg não
 * repassa o `CONSTRAINT` do 23514, então o gatilho é reconhecido pela mensagem exata; um teste de
 * integração confere que o texto existe na função do banco.
 */
export const RECUSA_CATEGORIA_EM_USO =
  'categorias: categoria com rateio de título não cancelado não muda analitica nem natureza';

/** O 23514 do gatilho `categorias_em_uso` → o mesmo 422 da conferência do service; senão `null`. */
export function regraDoPlano(erro: unknown): ErroRegra | null {
  const mensagem = mensagemDaChecagem(erro);
  return mensagem === RECUSA_CATEGORIA_EM_USO ? new ErroRegra('categoria_em_uso') : null;
}

/**
 * Roda a transação e troca o 23505 conhecido pelo 409 e o 23514 de `categorias_em_uso` pelo 422
 * (a transação já foi desfeita).
 */
export async function traduzindoConflitos<T>(escrita: () => Promise<T>): Promise<T> {
  try {
    return await escrita();
  } catch (erro) {
    throw conflitoDoPlano(erro) ?? regraDoPlano(erro) ?? erro;
  }
}
