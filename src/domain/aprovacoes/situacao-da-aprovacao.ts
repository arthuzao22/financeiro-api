import type { StatusDoTitulo } from '../titulos/titulo.maquina.js';
import type { StatusDaSolicitacao } from './solicitacao-aprovacao.maquina.js';

/** O que o título mostra da aprovação enquanto ela vale. */
export const SITUACOES_DA_APROVACAO = ['pendente', 'aprovada', 'rejeitada'] as const;
export type SituacaoDaAprovacao = (typeof SITUACOES_DA_APROVACAO)[number];

/** A última solicitação do título e o próprio título. */
export interface AprovacaoDoTitulo {
  readonly solicitacao: StatusDaSolicitacao;
  readonly titulo: StatusDoTitulo;
  readonly aprovadoEm: Date | null;
}

/**
 * A situação da aprovação do título, ou `null` quando a última solicitação não vale mais: foi
 * dispensada, substituída ou cancelada; o título foi cancelado; ou foi aprovada, mas o título perdeu o
 * `aprovadoEm` (o valor de agora ninguém aprovou).
 */
export function situacaoDaAprovacao(dados: AprovacaoDoTitulo): SituacaoDaAprovacao | null {
  if (dados.titulo === 'cancelado') return null;
  if (dados.solicitacao === 'aprovada' && dados.aprovadoEm === null) return null;
  return SITUACOES_DA_APROVACAO.find((situacao) => situacao === dados.solicitacao) ?? null;
}
