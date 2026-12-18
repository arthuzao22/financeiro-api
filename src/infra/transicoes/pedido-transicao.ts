import type { MaquinaDeEstados } from '../../domain/estados/maquina-de-estados.js';
import type { AtorDaTransicao, Origem } from '../../domain/estados/tipos.js';
import type { OrigemRequisicao } from '../../shared/http/origem.js';
import type { AlvoTransicao, CamposExtras, TabelaComEstado } from './tabelas-com-estado.js';

/** A ação e quem pede: o que é igual no pedido de um alvo e no de vários. */
export interface ComandoDeTransicao<E extends string, A extends string, C> {
  readonly maquina: MaquinaDeEstados<E, A, C>;
  readonly acao: A;
  readonly contexto: C;
  readonly ator: AtorDaTransicao;
  readonly origem: Origem;
  /** Obrigatória quando a transição `exigeJustificativa` (RN-17); vai para `depois.justificativa`. */
  readonly justificativa?: string;
  /** IP, user agent e requestId da requisição, para a auditoria. Ausente no worker. */
  readonly requisicao?: OrigemRequisicao;
  /** Colunas gravadas no mesmo UPDATE do status (lista fechada em TABELAS_COM_ESTADO). */
  readonly campos?: CamposExtras;
}

/** Tudo que o ExecutorDeTransicao precisa para aplicar uma ação. */
export interface PedidoTransicao<
  E extends string,
  A extends string,
  C,
  T extends string = TabelaComEstado,
> extends ComandoDeTransicao<E, A, C> {
  readonly alvo: AlvoTransicao<T>;
  /** Versão que o cliente leu (docs/02 §7). Divergiu → 409 `estado_alterado`. */
  readonly versao?: number;
}

/** Uma linha do lote, com a versão que quem chama leu (como no pedido de um alvo). */
export interface AlvoDoLote {
  readonly id: string;
  readonly versao?: number;
}

/**
 * A mesma ação em várias linhas da mesma tabela (contexto, justificativa e campos iguais para
 * todas). Cada alvo aparece uma vez.
 */
export interface PedidoTransicaoEmLote<
  E extends string,
  A extends string,
  C,
  T extends string = TabelaComEstado,
> extends ComandoDeTransicao<E, A, C> {
  readonly tabela: T;
  readonly alvos: readonly AlvoDoLote[];
}

export interface ResultadoTransicao<E extends string> {
  readonly de: E;
  readonly para: E;
  /** Versão da linha depois da mudança. */
  readonly versao: number;
}

export interface ResultadoDoAlvo<E extends string> extends ResultadoTransicao<E> {
  readonly id: string;
}
