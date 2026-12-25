import { maquinaDaSolicitacaoDeAprovacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type {
  ParcelaDaEmpresa,
  PedidosDeExcessoRepository,
  TetosPorParcela,
} from '../repositories/pedidos-de-excesso.repository.js';
import type { SolicitacaoTravada, TituloDaSolicitacao } from '../repositories/solicitacoes.repository.js';

export type { SolicitacaoTravada, TetosPorParcela };

export interface DependenciasDosPedidosDeExcesso {
  readonly pedidos: Pick<PedidosDeExcessoRepository, 'tetosVigentes' | 'travarPendente'>;
  readonly executor: Pick<ExecutorDeTransicao, 'executar'>;
}

export interface EncerramentoDoPedido {
  readonly pendente: SolicitacaoTravada;
  /** Quem liquidou a parcela: a auditoria registra a pessoa, com origem `sistema`. */
  readonly ator: Ator;
  readonly requisicao: OrigemRequisicao;
}

/**
 * Os pedidos de excesso de multa e juros como o módulo de baixas os usa, na transação de quem chama e com o
 * título já travado.
 */
export class PedidosDeExcessoService {
  constructor(private readonly deps: DependenciasDosPedidosDeExcesso) {}

  /** O teto que vale em cada parcela, liquidadas inclusive: o maior aprovado e não derrubado (D72 a). */
  async tetosVigentes(tx: Tx, titulo: TituloDaSolicitacao): Promise<TetosPorParcela> {
    return this.deps.pedidos.tetosVigentes(tx, titulo);
  }

  /** Trava e devolve o pedido pendente da parcela, ou `null`. */
  async travarPendente(tx: Tx, parcela: ParcelaDaEmpresa): Promise<SolicitacaoTravada | null> {
    return this.deps.pedidos.travarPendente(tx, parcela);
  }

  /**
   * A parcela foi liquidada (D74 e): o pedido vira `cancelada`, com auditoria `aprovacao.cancelar` e evento,
   * sem aviso (D77 e). Antes das conferências adiadas: o banco recusa parcela liquidada com pedido pendente.
   */
  async encerrar(tx: Tx, { pendente, ator, requisicao }: EncerramentoDoPedido): Promise<void> {
    await this.deps.executor.executar(tx, {
      maquina: maquinaDaSolicitacaoDeAprovacao,
      alvo: { tabela: 'solicitacoes_aprovacao', id: pendente.id },
      versao: pendente.versao,
      acao: 'cancelar',
      contexto: null,
      ator,
      origem: 'sistema',
      requisicao,
    });
  }
}
