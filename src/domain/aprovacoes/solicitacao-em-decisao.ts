import type { Aprovador, Nivel } from './nivel.js';
import type { StatusDaSolicitacao } from './solicitacao-aprovacao.maquina.js';

/** Uma decisão gravada (`aprovacao_decisoes`): definitiva, nunca muda. */
export interface DecisaoRegistrada {
  readonly nivel: number;
  readonly usuarioId: string;
  readonly decisao: 'aprovar' | 'rejeitar';
}

/** A solicitação como o motor a vê: tudo dela própria, nada da regra viva nem de solicitação antiga. */
export interface SolicitacaoEmDecisao {
  readonly status: StatusDaSolicitacao;
  readonly nivelAtual: number;
  /** Do retrato da regra tirado ao abrir. */
  readonly niveis: readonly Nivel[];
  /** Só desta solicitação: depois do reinício, quem aprovou antes pode aprovar de novo (D60 c). */
  readonly decisoes: readonly DecisaoRegistrada[];
  readonly criadorId: string;
  /** Todos os que fizeram edição sensível desde a última aprovação ou, sem nenhuma, desde a criação (D64 n). */
  readonly editoresSensiveisIds: readonly string[];
  /** Quem pediu o excesso desde a última decisão da parcela (D74 d); vazia na solicitação do título. */
  readonly solicitantesIds: readonly string[];
}

/** O que os guards de quem decide recebem. */
export interface ContextoDaDecisao {
  readonly solicitacao: SolicitacaoEmDecisao;
  /** O nível atual. */
  readonly nivel: Nivel;
  readonly aprovador: Aprovador;
}

/** Quantas aprovações o nível já tem. */
export function aprovacoesNoNivel(decisoes: readonly DecisaoRegistrada[], ordem: number): number {
  return decisoes.filter((decisao) => decisao.nivel === ordem && decisao.decisao === 'aprovar').length;
}
