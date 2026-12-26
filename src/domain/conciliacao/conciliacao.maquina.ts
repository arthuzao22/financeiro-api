import { MaquinaDeEstados } from '../estados/maquina-de-estados.js';

/** Estados da conciliação. Não existe "parcial": ou a soma bate, ou não concilia (RN-20). */
export const STATUS_DA_CONCILIACAO = ['ativa', 'desfeita'] as const;
export type StatusDaConciliacao = (typeof STATUS_DA_CONCILIACAO)[number];

export const ACOES_DA_CONCILIACAO = ['desfazer'] as const;
export type AcaoDaConciliacao = (typeof ACOES_DA_CONCILIACAO)[number];

export type ContextoDaConciliacao = null;

/**
 * Ciclo de vida da conciliação. Desfazer só desliga: a movimentação continua (RN-19), e as linhas voltam a
 * pendentes. Conciliar de novo cria outra conciliação.
 *
 *   ativa --desfazer (justificativa, RN-17)--> desfeita
 */
export const maquinaDaConciliacao = new MaquinaDeEstados<
  StatusDaConciliacao,
  AcaoDaConciliacao,
  ContextoDaConciliacao
>({
  nome: 'conciliacao',
  estados: STATUS_DA_CONCILIACAO,
  finais: ['desfeita'],
  transicoes: [
    [
      'desfazer',
      {
        de: ['ativa'],
        para: 'desfeita',
        origens: ['painel'],
        permissao: 'conciliacao.desfazer',
        exigeJustificativa: true,
      },
    ],
  ],
});
