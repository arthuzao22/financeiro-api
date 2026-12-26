import { maquinaDaSolicitacaoDeAprovacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type {
  ParcelasDaEmpresa,
  PedidosDeExcessoRepository,
  TetosPorParcela,
  TitulosDasSolicitacoes,
} from '../repositories/pedidos-de-excesso.repository.js';
import type { SolicitacaoTravada } from '../repositories/solicitacoes.repository.js';

export type { SolicitacaoTravada, TetosPorParcela };

export interface DependenciasDosPedidosDeExcesso {
  readonly pedidos: Pick<PedidosDeExcessoRepository, 'tetosVigentes' | 'travarPendentes'>;
  readonly executor: Pick<ExecutorDeTransicao, 'executarEmLote'>;
}

export interface EncerramentoDosPedidos {
  readonly pendentes: readonly SolicitacaoTravada[];
  /** Quem liquidou as parcelas: a auditoria registra a pessoa, com origem `sistema`. */
  readonly ator: Ator;
  readonly requisicao: OrigemRequisicao;
}

/**
 * Os pedidos de excesso de multa e juros como o módulo de baixas os usa, na transação de quem chama e com o
 * título já travado, um ou vários.
 */
export class PedidosDeExcessoService {
  constructor(private readonly deps: DependenciasDosPedidosDeExcesso) {}

  /** O teto que vale em cada parcela, liquidadas inclusive: o maior aprovado e não derrubado (D72 a). */
  async tetosVigentes(tx: Tx, titulos: TitulosDasSolicitacoes): Promise<TetosPorParcela> {
    return this.deps.pedidos.tetosVigentes(tx, titulos);
  }

  /** Trava e devolve os pedidos pendentes das parcelas, por id; a parcela sem pedido não vem. */
  async travarPendentes(tx: Tx, parcelas: ParcelasDaEmpresa): Promise<SolicitacaoTravada[]> {
    return this.deps.pedidos.travarPendentes(tx, parcelas);
  }

  /**
   * As parcelas foram liquidadas (D74 e): cada pedido vira `cancelada`, com auditoria `aprovacao.cancelar` e
   * evento, sem aviso (D77 e). Antes das conferências adiadas: o banco recusa parcela liquidada com
   * pedido pendente.
   */
  async encerrar(tx: Tx, { pendentes, ator, requisicao }: EncerramentoDosPedidos): Promise<void> {
    await this.deps.executor.executarEmLote(tx, {
      maquina: maquinaDaSolicitacaoDeAprovacao,
      tabela: 'solicitacoes_aprovacao',
      alvos: pendentes,
      acao: 'cancelar',
      contexto: null,
      ator,
      origem: 'sistema',
      requisicao,
    });
  }
}
