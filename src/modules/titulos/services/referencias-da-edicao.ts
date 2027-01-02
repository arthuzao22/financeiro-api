import type { PlanoDeEdicao } from '../../../domain/titulos/edicao-do-titulo.js';
import type { DestinoDoRateio } from '../../../domain/titulos/rateio.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { DadosDoTitulo } from '../repositories/titulos.repository.js';
import type { ContextoDasReferencias, ReferenciasDaCriacao } from '../regras/contexto-das-referencias.js';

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

/** Categorias e centros das linhas finais que não estavam nas gravadas. */
function destinosNovos(
  finais: readonly DestinoDoRateio[],
  gravadas: readonly DestinoDoRateio[],
): Pick<ContextoDasReferencias, 'categoriaIds' | 'centroIds'> {
  return {
    categoriaIds: novos(
      finais.map((linha) => linha.categoriaId),
      gravadas.map((linha) => linha.categoriaId),
    ),
    centroIds: novos(
      finais.map((linha) => linha.centroDeCustoId),
      gravadas.map((linha) => linha.centroDeCustoId),
    ),
  };
}

/** As referências de um cadastro editado, como estavam e como ficam. */
export interface TrocaDeReferencias {
  readonly antes: Omit<ReferenciasDaCriacao, 'organizacaoId'>;
  readonly depois: ReferenciasDaCriacao;
}

/** O critério de `contextoDaEdicao` para quem tem uma conta prevista só (a recorrência, S8.3b). */
export function contextoDaTroca(tx: Tx, { antes, depois }: TrocaDeReferencias): ContextoDasReferencias {
  return {
    tx,
    organizacaoId: depois.organizacaoId,
    pessoaId: depois.pessoaId,
    conferirPessoaAtiva: depois.pessoaId !== antes.pessoaId,
    ...destinosNovos(depois.rateio, antes.rateio),
    contaPrevistaId: depois.contaPrevistaId === antes.contaPrevistaId ? null : depois.contaPrevistaId,
  };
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
  return {
    tx,
    organizacaoId: edicao.organizacaoId,
    pessoaId: plano.campos.pessoaId,
    conferirPessoaAtiva: plano.pessoaTrocada,
    ...destinosNovos(plano.rateio?.linhas ?? [], antes.rateio),
    contaPrevistaId: contaNova(edicao),
  };
}
