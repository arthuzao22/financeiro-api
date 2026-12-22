import { MaquinaDeEstados } from '../estados/maquina-de-estados.js';
import { semBaixasGuard, type ContextoDoTitulo } from './sem-baixas.guard.js';

/** Tipos do título (`titulos_tipo_ck`). */
export const TIPOS_DO_TITULO = ['pagar', 'receber'] as const;
export type TipoDoTitulo = (typeof TIPOS_DO_TITULO)[number];

/** Estados do título (`docs/02` §8). */
export const STATUS_DO_TITULO = [
  'aguardando_aprovacao',
  'aberto',
  'rejeitado',
  'liquidado',
  'cancelado',
] as const;
export type StatusDoTitulo = (typeof STATUS_DO_TITULO)[number];

export const ACOES_DO_TITULO = [
  'aprovar',
  'rejeitar',
  'reenviar',
  'voltar_para_aprovacao',
  'dispensar_aprovacao',
  'liquidar',
  'reabrir',
  'cancelar',
] as const;
export type AcaoDoTitulo = (typeof ACOES_DO_TITULO)[number];

/**
 * Ciclo de vida do título (D50 e). Só `cancelado` é final. As ações de sistema vêm da aprovação
 * (P12) e das baixas (P13); o painel só reenvia e cancela.
 *
 *   aguardando_aprovacao --aprovar--> aberto --liquidar--> liquidado --reabrir--> aberto
 *   aguardando_aprovacao --rejeitar (justificativa)--> rejeitado --reenviar--> aguardando_aprovacao
 *   aberto --voltar_para_aprovacao--> aguardando_aprovacao
 *   aguardando_aprovacao | rejeitado --dispensar_aprovacao (saiu de toda regra, D61 f)--> aberto
 *   aberto | aguardando_aprovacao | rejeitado --cancelar (justificativa, sem baixas)--> cancelado
 */
export const maquinaDoTitulo = new MaquinaDeEstados<StatusDoTitulo, AcaoDoTitulo, ContextoDoTitulo>({
  nome: 'titulo',
  estados: STATUS_DO_TITULO,
  finais: ['cancelado'],
  transicoes: [
    ['aprovar', { de: ['aguardando_aprovacao'], para: 'aberto', origens: ['sistema'] }],
    [
      'rejeitar',
      { de: ['aguardando_aprovacao'], para: 'rejeitado', origens: ['sistema'], exigeJustificativa: true },
    ],
    [
      'reenviar',
      { de: ['rejeitado'], para: 'aguardando_aprovacao', origens: ['painel'], permissao: 'titulos.editar' },
    ],
    ['voltar_para_aprovacao', { de: ['aberto'], para: 'aguardando_aprovacao', origens: ['sistema'] }],
    [
      'dispensar_aprovacao',
      { de: ['aguardando_aprovacao', 'rejeitado'], para: 'aberto', origens: ['sistema'] },
    ],
    ['liquidar', { de: ['aberto'], para: 'liquidado', origens: ['sistema'] }],
    ['reabrir', { de: ['liquidado'], para: 'aberto', origens: ['sistema'] }],
    [
      'cancelar',
      {
        de: ['aberto', 'aguardando_aprovacao', 'rejeitado'],
        para: 'cancelado',
        origens: ['painel'],
        permissao: 'titulos.cancelar',
        guards: [semBaixasGuard],
        exigeJustificativa: true,
      },
    ],
  ],
});
