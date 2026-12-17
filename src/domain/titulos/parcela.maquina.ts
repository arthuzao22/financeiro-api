import { MaquinaDeEstados } from '../estados/maquina-de-estados.js';

/** Estados da parcela (`docs/02` §8). "Vencida" não é estado (ver `estaVencida`). */
export const STATUS_DA_PARCELA = ['aberta', 'parcial', 'liquidada', 'cancelada'] as const;
export type StatusDaParcela = (typeof STATUS_DA_PARCELA)[number];

export const ACOES_DA_PARCELA = [
  'baixar_parcial',
  'liquidar',
  'estornar_para_parcial',
  'estornar_para_aberta',
  'cancelar',
] as const;
export type AcaoDaParcela = (typeof ACOES_DA_PARCELA)[number];

/** Sem guarda: o destino da baixa ou do estorno vem de `situacaoApos`. */
export type ContextoDaParcela = null;

/**
 * Ciclo de vida da parcela (D50 e). Toda ação é do sistema (baixa, estorno, cancelamento do
 * título); o painel nunca muda a parcela direto. Só `cancelada` é final.
 */
export const maquinaDaParcela = new MaquinaDeEstados<StatusDaParcela, AcaoDaParcela, ContextoDaParcela>({
  nome: 'parcela',
  estados: STATUS_DA_PARCELA,
  finais: ['cancelada'],
  transicoes: [
    ['baixar_parcial', { de: ['aberta', 'parcial'], para: 'parcial', origens: ['sistema'] }],
    ['liquidar', { de: ['aberta', 'parcial'], para: 'liquidada', origens: ['sistema'] }],
    ['estornar_para_parcial', { de: ['liquidada', 'parcial'], para: 'parcial', origens: ['sistema'] }],
    ['estornar_para_aberta', { de: ['parcial', 'liquidada'], para: 'aberta', origens: ['sistema'] }],
    ['cancelar', { de: ['aberta'], para: 'cancelada', origens: ['sistema'] }],
  ],
});
