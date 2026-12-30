import type { SugestoesDaLinha } from './pontuador-de-conciliacao.js';

/** Uma linha do extrato e a movimentação sugerida para ela. */
export interface ParSugerido {
  readonly linhaId: string;
  readonly movimentacaoId: string;
}

/**
 * Os pares que não são (ou não são mais) sugestão `alta`, na ordem recebida: só `alta` se aceita em lote. A
 * linha que não foi avaliada conta como mudada, e parcela nunca serve.
 */
export function paresQueMudaram<P extends ParSugerido>(
  pares: readonly P[],
  avaliadas: readonly SugestoesDaLinha[],
): readonly P[] {
  const porLinha = new Map(avaliadas.map(({ linhaId, sugestoes }) => [linhaId, sugestoes]));
  return pares.filter(({ linhaId, movimentacaoId }) => {
    const sugestoes = porLinha.get(linhaId) ?? [];
    return !sugestoes.some(
      ({ candidata: { id, origem }, confianca }) =>
        confianca === 'alta' && origem === 'movimentacao' && id === movimentacaoId,
    );
  });
}
