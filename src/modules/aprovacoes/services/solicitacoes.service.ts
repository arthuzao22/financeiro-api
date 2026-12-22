import { maquinaDaSolicitacaoDeAprovacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { SolicitacoesRepository } from '../repositories/solicitacoes.repository.js';

/** O título cuja aprovação se encerra; a empresa é a do ator. */
export interface EncerramentoDaSolicitacao {
  readonly tituloId: string;
  /** Quem mexeu no título: a auditoria registra a pessoa, com origem `sistema`. */
  readonly ator: Ator;
  readonly requisicao: OrigemRequisicao;
}

/**
 * A solicitação de aprovação do título, na transação de quem chama: a fronteira do módulo de
 * aprovações com o de títulos (P12). Nasceu na S5.2 só com o cancelamento; abrir, substituir e
 * dispensar entram na S5.4.
 */
export class SolicitacoesService {
  constructor(
    private readonly solicitacoes: SolicitacoesRepository,
    private readonly executor: ExecutorDeTransicao,
  ) {}

  /**
   * Título cancelado: a pendente vira `cancelada` (auditoria `aprovacao.cancelar` e evento); sem
   * pendente, não faz nada. O banco recusa no COMMIT título cancelado com solicitação pendente. Quem
   * chama já travou o título e as parcelas, nessa ordem.
   */
  async cancelar(tx: Tx, pedido: EncerramentoDaSolicitacao): Promise<void> {
    const { ator, tituloId, requisicao } = pedido;
    const pendente = await this.solicitacoes.travarPendente(tx, {
      organizacaoId: ator.organizacaoId,
      tituloId,
    });
    if (pendente === null) return;
    await this.executor.executar(tx, {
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
