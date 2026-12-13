import type { Permissao } from '../permissoes/catalogo.js';

/**
 * De onde veio a ação. A permissão do papel só é conferida em `painel`: `sistema` (worker, jobs)
 * e `integracao` (evento de provedor, ex.: cobrança paga) já passaram por outro controle. Vai
 * para a auditoria em `depois.origem`.
 *
 * Risco aceito até a S1: a origem é um parâmetro livre do pedido, então um service que passasse
 * `sistema` numa rota pularia a permissão. Na S1 o `Solicitante` fixa 'painel' nas rotas.
 */
export type Origem = 'painel' | 'sistema' | 'integracao';

/**
 * O que a máquina precisa de quem pede a ação. A classe `Ator` (`domain/permissoes/ator.ts`, S1.2)
 * satisfaz esta forma; a permissão é a do catálogo (`domain/permissoes/catalogo.ts`).
 */
export interface AtorDaTransicao {
  /** Quem fez (null para o sistema). */
  readonly usuarioId: string | null;
  pode(permissao: Permissao): boolean;
}

/** Regra pura avaliada antes de uma transição. `codigo` vira o código do erro 422. */
export interface Guard<C> {
  readonly codigo: string;
  permite(contexto: C): boolean;
}

export interface Transicao<E extends string, C> {
  readonly de: readonly E[];
  readonly para: E;
  readonly origens: readonly Origem[];
  /** Permissão do catálogo exigida quando a origem é `painel`. */
  readonly permissao?: Permissao;
  readonly guards?: readonly Guard<C>[];
  /** Operação crítica (RN-17): o executor exige a justificativa antes de gravar. */
  readonly exigeJustificativa?: boolean;
}

export interface PedidoDeAcao<E extends string, A extends string, C> {
  readonly acao: A;
  readonly estado: E;
  readonly contexto: C;
  readonly ator: AtorDaTransicao;
  readonly origem: Origem;
}

export interface DefinicaoMaquina<E extends string, A extends string, C> {
  /**
   * O nome da máquina é o prefixo e a ação é o verbo do catálogo de auditoria (docs/02 §9), ex.:
   * `titulo` + `cancelar` = `titulo.cancelar`; o registro do executor É o registro do catálogo —
   * o service não audita de novo a mesma entidade.
   */
  readonly nome: string;
  readonly estados: readonly E[];
  readonly finais: readonly E[];
  readonly transicoes: readonly (readonly [A, Transicao<E, C>])[];
}

export type ConsultaDeAcoes<E extends string, C> = Omit<PedidoDeAcao<E, never, C>, 'acao'>;
