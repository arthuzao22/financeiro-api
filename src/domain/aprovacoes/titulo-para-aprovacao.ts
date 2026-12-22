import type { TipoDoTitulo } from '../titulos/titulo.maquina.js';
import type { Dinheiro } from '../valores/dinheiro.js';

/** Destino de uma linha do rateio com os ancestrais, já resolvidos pelo service. */
export interface LinhaParaAprovacao {
  /** A categoria da linha e todos os pais dela. */
  readonly categoriaComAncestrais: readonly string[];
  /** O centro da linha e todos os pais dele; vazio quando a linha não tem centro. */
  readonly centroComAncestrais: readonly string[];
}

/** O que a escolha da regra precisa saber do título. */
export interface TituloParaAprovacao {
  readonly tipo: TipoDoTitulo;
  /** Soma das parcelas não canceladas, sem multa, juros nem desconto (D54 d). */
  readonly valorTotal: Dinheiro;
  readonly rateio: readonly LinhaParaAprovacao[];
}
