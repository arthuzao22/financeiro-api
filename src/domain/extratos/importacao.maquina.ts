import type { Guard } from '../estados/tipos.js';
import { MaquinaDeEstados } from '../estados/maquina-de-estados.js';

/** Estados da importação de extrato. */
export const STATUS_DA_IMPORTACAO = [
  'processando',
  'pronta',
  'falhou',
  'confirmada',
  'descartada',
  'expirada',
  'desfeita',
] as const;
export type StatusDaImportacao = (typeof STATUS_DA_IMPORTACAO)[number];

export const ACOES_DA_IMPORTACAO = [
  'concluir_leitura',
  'falhar',
  'confirmar',
  'descartar',
  'expirar',
  'desfazer',
] as const;
export type AcaoDaImportacao = (typeof ACOES_DA_IMPORTACAO)[number];

export interface ContextoDaImportacao {
  /** A pré-visualização passou do prazo (`expira_em`). */
  readonly prazoVencido: boolean;
  /**
   * O arquivo diz ser de outra conta e o pedido não confirma que é esta mesma (D98). A confirmação vem no
   * próprio pedido: ao calcular `acoesPermitidas`, passe `false`, ou a ação sumiria da tela.
   */
  readonly faltaConfirmarConta: boolean;
  /** A conta foi desativada com a prévia aberta. */
  readonly contaInativa: boolean;
  /** A conta virou caixa com a prévia aberta: não tem banco nem extrato. */
  readonly contaSemExtrato: boolean;
  /** Alguma linha da importação está numa conciliação ativa. */
  readonly temLinhaConciliada: boolean;
  /** Um lançamento nascido do extrato esteve com alguma linha dela, foi desconciliado e continua valendo. */
  readonly temLancamentoSolto: boolean;
  /** A conta tem outra importação `processando` ou `pronta`. */
  readonly temOutraAberta: boolean;
}

const noPrazoGuard: Guard<ContextoDaImportacao> = {
  codigo: 'importacao_expirada',
  permite: (contexto) => !contexto.prazoVencido,
};

const prazoVencidoGuard: Guard<ContextoDaImportacao> = {
  codigo: 'importacao_no_prazo',
  permite: (contexto) => contexto.prazoVencido,
};

/** D98: conta do arquivo diferente da escolhida exige confirmação explícita. */
const contaConfirmadaGuard: Guard<ContextoDaImportacao> = {
  codigo: 'conta_divergente_nao_confirmada',
  permite: (contexto) => !contexto.faltaConfirmarConta,
};

const contaAtivaGuard: Guard<ContextoDaImportacao> = {
  codigo: 'conta_inativa',
  permite: (contexto) => !contexto.contaInativa,
};

const contaComExtratoGuard: Guard<ContextoDaImportacao> = {
  codigo: 'conta_nao_aceita_extrato',
  permite: (contexto) => !contexto.contaSemExtrato,
};

/** D97: só se desfaz a importação sem nada conciliado; desconcilie antes. */
const semConciliadaGuard: Guard<ContextoDaImportacao> = {
  codigo: 'importacao_com_conciliacao',
  permite: (contexto) => !contexto.temLinhaConciliada,
};

/**
 * RN-07c: reimportado o arquivo, a linha volta com outro id, e nada impediria lançar o mesmo dinheiro de novo.
 * Estorne o lançamento ou concilie-o de novo, com linha de outra importação, antes.
 */
const semLancamentoSoltoGuard: Guard<ContextoDaImportacao> = {
  codigo: 'importacao_com_lancamento',
  permite: (contexto) => !contexto.temLancamentoSolto,
};

/**
 * A outra foi comparada com as linhas desta. Desfeita esta, as que lá constam como já importadas não
 * entrariam por nenhuma das duas, e os lançamentos sumiriam.
 */
const semOutraAbertaGuard: Guard<ContextoDaImportacao> = {
  codigo: 'importacao_em_andamento',
  permite: (contexto) => !contexto.temOutraAberta,
};

/**
 * Ciclo de vida da importação. Nada entra no extrato sem `confirmar`.
 *
 *   processando --concluir_leitura--> pronta
 *   pronta --confirmar (no prazo, conta confirmada, ativa e que não é caixa)--> confirmada
 *   processando --falhar--> falhou
 *   processando | pronta --descartar--> descartada
 *   processando | pronta --expirar (prazo vencido e outra importação pedida)--> expirada
 *   (a leitura que travou também: sem isso, a conta ficaria presa)
 *   confirmada --desfazer (justificativa; nada conciliado, D97; nenhum lançamento solto; nenhuma outra aberta
 *   na conta)--> desfeita
 */
export const maquinaDaImportacao = new MaquinaDeEstados<
  StatusDaImportacao,
  AcaoDaImportacao,
  ContextoDaImportacao
>({
  nome: 'importacao',
  estados: STATUS_DA_IMPORTACAO,
  finais: ['falhou', 'descartada', 'expirada', 'desfeita'],
  transicoes: [
    ['concluir_leitura', { de: ['processando'], para: 'pronta', origens: ['sistema'] }],
    ['falhar', { de: ['processando'], para: 'falhou', origens: ['sistema'] }],
    [
      'confirmar',
      {
        de: ['pronta'],
        para: 'confirmada',
        origens: ['painel'],
        permissao: 'extratos.importar',
        guards: [noPrazoGuard, contaConfirmadaGuard, contaAtivaGuard, contaComExtratoGuard],
      },
    ],
    [
      'descartar',
      {
        de: ['processando', 'pronta'],
        para: 'descartada',
        origens: ['painel'],
        permissao: 'extratos.importar',
      },
    ],
    [
      'expirar',
      { de: ['processando', 'pronta'], para: 'expirada', origens: ['sistema'], guards: [prazoVencidoGuard] },
    ],
    [
      'desfazer',
      {
        de: ['confirmada'],
        para: 'desfeita',
        origens: ['painel'],
        permissao: 'extratos.importar',
        guards: [semConciliadaGuard, semLancamentoSoltoGuard, semOutraAbertaGuard],
        exigeJustificativa: true,
      },
    ],
  ],
});
