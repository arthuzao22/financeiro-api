import { ErroRegra } from '../../shared/errors/index.js';
import type { StatusDoTitulo } from './titulo.maquina.js';

/** Estados em que falta a aprovação de todos os níveis. */
const SEM_APROVACAO: readonly StatusDoTitulo[] = ['aguardando_aprovacao', 'rejeitado'];

/**
 * RN-09: o título não aceita baixa até ser aprovado em todos os níveis → 422 `aprovacao_pendente`
 * com `detalhes.status`. Só confere a aprovação: liquidado e cancelado são com a baixa (S6).
 */
export function exigirLiberadoParaBaixa(status: StatusDoTitulo): void {
  if (SEM_APROVACAO.includes(status)) throw new ErroRegra('aprovacao_pendente', { status });
}
