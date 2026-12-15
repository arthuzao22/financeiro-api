import type { SessaoAutenticada } from './requisicao.js';

/** O que o `exigirSegundoFator` precisa saber, relido a cada requisição (sem cache). */
export interface SituacaoDoSegundoFator {
  /** O usuário tem o 2FA ativado (`usuarios_segundo_fator.ativado_em` preenchido). */
  readonly cadastroAtivo: boolean;
  /** A sessão atual já confirmou o segundo fator (`sessoes.segundo_fator_em` preenchido). */
  readonly sessaoConfirmada: boolean;
}

/**
 * Porta do `exigirSegundoFator` (S2.4a, D36): lê, em `comUsuario`, o cadastro do usuário e a marca
 * da sessão. O módulo auth implementa (`SegundoFatorService`).
 */
export interface LeitorDeSegundoFator {
  situacao(sessao: SessaoAutenticada): Promise<SituacaoDoSegundoFator>;
}
