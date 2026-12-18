import type { PlanoDeEdicao } from '../../../domain/titulos/edicao-do-titulo.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { DadosDoTitulo } from '../repositories/titulos.repository.js';
import type { ContextoDasReferencias } from '../regras/contexto-das-referencias.js';

/** O que a edição sabe para escolher as referências a conferir. */
export interface ReferenciasEmEdicao {
  readonly organizacaoId: string;
  readonly antes: DadosDoTitulo;
  readonly plano: PlanoDeEdicao;
  /** `contaPrevistaId` como veio no corpo (ausente = undefined). */
  readonly contaPedida: string | null | undefined;
}

/** Os ids (sem nulos nem repetição) que não estavam entre os gravados. */
function novos(pedidos: readonly (string | null)[], gravados: readonly (string | null)[]): string[] {
  const ja = new Set(gravados);
  return [...new Set(pedidos)].filter((id): id is string => id !== null && !ja.has(id));
}

/** Conta enviada e diferente da de alguma parcela ativa; a herdada ou a já de todas não se confere. */
function contaNova(edicao: ReferenciasEmEdicao): string | null {
  const { contaPedida, antes } = edicao;
  if (contaPedida === undefined || contaPedida === null) return null;
  const ativas = antes.parcelas.filter((parcela) => parcela.status !== 'cancelada');
  return ativas.every((parcela) => parcela.contaPrevistaId === contaPedida) ? null : contaPedida;
}

/**
 * D54 (h): na edição só o que entra de novo é conferido — a pessoa trocada (ativa), categorias e
 * centros que não estavam no rateio gravado e a conta prevista enviada e nova. A pessoa final é
 * sempre travada (fila da RN-07b); referência desativada já vinculada não trava a edição.
 */
export function contextoDaEdicao(tx: Tx, edicao: ReferenciasEmEdicao): ContextoDasReferencias {
  const { antes, plano } = edicao;
  const linhas = plano.rateio?.linhas ?? [];
  return {
    tx,
    organizacaoId: edicao.organizacaoId,
    pessoaId: plano.campos.pessoaId,
    conferirPessoaAtiva: plano.pessoaTrocada,
    categoriaIds: novos(
      linhas.map((linha) => linha.categoriaId),
      antes.rateio.map((linha) => linha.categoriaId),
    ),
    centroIds: novos(
      linhas.map((linha) => linha.centroDeCustoId),
      antes.rateio.map((linha) => linha.centroDeCustoId),
    ),
    contaPrevistaId: contaNova(edicao),
  };
}
