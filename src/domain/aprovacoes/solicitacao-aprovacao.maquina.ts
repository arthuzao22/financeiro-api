import { MaquinaDeEstados } from '../estados/maquina-de-estados.js';

/** Estados da solicitação de aprovação (`docs/02` §8). */
export const STATUS_DA_SOLICITACAO = [
  'pendente',
  'aprovada',
  'rejeitada',
  'cancelada',
  'substituida',
  'dispensada',
] as const;
export type StatusDaSolicitacao = (typeof STATUS_DA_SOLICITACAO)[number];

export const ACOES_DA_SOLICITACAO = [
  'registrar_aprovacao',
  'avancar_nivel',
  'aprovar',
  'rejeitar',
  'cancelar',
  'substituir',
  'dispensar',
] as const;
export type AcaoDaSolicitacao = (typeof ACOES_DA_SOLICITACAO)[number];

/** Sem guard: a segregação (RN-08) é 403 e fica no `MotorDeAprovacao`; guard daqui seria 422. */
export type ContextoDaSolicitacao = null;

/**
 * Ciclo de vida da solicitação. Só `pendente` tem saída. O painel decide (quem escolhe entre
 * `registrar_aprovacao`, `avancar_nivel` e `aprovar` é o motor); o sistema encerra. O sistema nunca
 * aprova nem rejeita (RN-11).
 *
 *   pendente --registrar_aprovacao (falta gente no nível) | avancar_nivel--> pendente
 *   pendente --aprovar (último nível completo)--> aprovada
 *   pendente --rejeitar (justificativa, RN-12)--> rejeitada
 *   pendente --cancelar (título cancelado; no pedido de excesso, também a edição sensível e a liquidação da
 *                        parcela)--> cancelada
 *   pendente --substituir (edição sensível reinicia numa solicitação nova, D60 c)--> substituida
 *   pendente --dispensar (edição saiu de toda regra, D60 d)--> dispensada
 */
export const maquinaDaSolicitacaoDeAprovacao = new MaquinaDeEstados<
  StatusDaSolicitacao,
  AcaoDaSolicitacao,
  ContextoDaSolicitacao
>({
  nome: 'aprovacao',
  estados: STATUS_DA_SOLICITACAO,
  finais: ['aprovada', 'rejeitada', 'cancelada', 'substituida', 'dispensada'],
  transicoes: [
    [
      'registrar_aprovacao',
      { de: ['pendente'], para: 'pendente', origens: ['painel'], permissao: 'titulos.aprovar' },
    ],
    [
      'avancar_nivel',
      { de: ['pendente'], para: 'pendente', origens: ['painel'], permissao: 'titulos.aprovar' },
    ],
    ['aprovar', { de: ['pendente'], para: 'aprovada', origens: ['painel'], permissao: 'titulos.aprovar' }],
    [
      'rejeitar',
      {
        de: ['pendente'],
        para: 'rejeitada',
        origens: ['painel'],
        permissao: 'titulos.aprovar',
        exigeJustificativa: true,
      },
    ],
    ['cancelar', { de: ['pendente'], para: 'cancelada', origens: ['sistema'] }],
    ['substituir', { de: ['pendente'], para: 'substituida', origens: ['sistema'] }],
    ['dispensar', { de: ['pendente'], para: 'dispensada', origens: ['sistema'] }],
  ],
});
