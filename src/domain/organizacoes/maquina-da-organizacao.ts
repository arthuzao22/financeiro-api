import { MaquinaDeEstados } from '../estados/maquina-de-estados.js';
import type { AtorDaTransicao } from '../estados/tipos.js';

/** Estados da empresa (CHECK `organizacoes_status_ck`). */
export const STATUS_DA_ORGANIZACAO = ['pendente', 'ativa', 'suspensa', 'rejeitada'] as const;
export type StatusDaOrganizacao = (typeof STATUS_DA_ORGANIZACAO)[number];

/** Ações da plataforma sobre a empresa (S2.4b, D36 j). */
export const ACOES_DA_ORGANIZACAO = ['aprovar', 'rejeitar', 'suspender', 'reativar'] as const;
export type AcaoDaOrganizacao = (typeof ACOES_DA_ORGANIZACAO)[number];

/**
 * Sem guarda: a máquina só decide o estado de origem e de destino. As ações são do admin da
 * plataforma, que não tem permissão de empresa: nenhuma transição declara `permissao`.
 */
export type ContextoDaOrganizacao = null;

/**
 * Ciclo de vida da empresa na plataforma (`docs/02` §8):
 *
 *   pendente --aprovar--> ativa --suspender (justificativa)--> suspensa --reativar--> ativa
 *   pendente --rejeitar (justificativa)--> rejeitada (terminal; contestação na S2.5, D36 j)
 */
export const maquinaDaOrganizacao = new MaquinaDeEstados<
  StatusDaOrganizacao,
  AcaoDaOrganizacao,
  ContextoDaOrganizacao
>({
  nome: 'organizacao',
  estados: STATUS_DA_ORGANIZACAO,
  finais: ['rejeitada'],
  transicoes: [
    ['aprovar', { de: ['pendente'], para: 'ativa', origens: ['painel'] }],
    ['rejeitar', { de: ['pendente'], para: 'rejeitada', origens: ['painel'], exigeJustificativa: true }],
    ['suspender', { de: ['ativa'], para: 'suspensa', origens: ['painel'], exigeJustificativa: true }],
    ['reativar', { de: ['suspensa'], para: 'ativa', origens: ['painel'] }],
  ],
});

/** O admin da plataforma diante da máquina: sem permissão de empresa (as transições não pedem). */
export function adminComoAtor(usuarioId: string): AtorDaTransicao {
  return { usuarioId, pode: () => false };
}
