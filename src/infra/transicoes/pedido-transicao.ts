import type { MaquinaDeEstados } from '../../domain/estados/maquina-de-estados.js';
import type { AtorDaTransicao, Origem } from '../../domain/estados/tipos.js';
import type { OrigemRequisicao } from '../../shared/http/origem.js';
import type { AlvoTransicao, CamposExtras, TabelaComEstado } from './tabelas-com-estado.js';

/** Tudo que o ExecutorDeTransicao precisa para aplicar uma ação. */
export interface PedidoTransicao<E extends string, A extends string, C, T extends string = TabelaComEstado> {
  readonly maquina: MaquinaDeEstados<E, A, C>;
  readonly alvo: AlvoTransicao<T>;
  readonly acao: A;
  readonly contexto: C;
  readonly ator: AtorDaTransicao;
  readonly origem: Origem;
  /** Versão que o cliente leu (docs/02 §7). Divergiu → 409 `estado_alterado`. */
  readonly versao?: number;
  /** Obrigatória quando a transição `exigeJustificativa` (RN-17); vai para `depois.justificativa`. */
  readonly justificativa?: string;
  /** IP, user agent e requestId da requisição, para a auditoria. Ausente no worker. */
  readonly requisicao?: OrigemRequisicao;
  /** Colunas gravadas no mesmo UPDATE do status (lista fechada em TABELAS_COM_ESTADO). */
  readonly campos?: CamposExtras;
}

export interface ResultadoTransicao<E extends string> {
  readonly de: E;
  readonly para: E;
  /** Versão da linha depois da mudança. */
  readonly versao: number;
}
