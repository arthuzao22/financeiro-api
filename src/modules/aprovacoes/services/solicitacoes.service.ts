import { maquinaDaSolicitacaoDeAprovacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { RegraGravada } from '../repositories/regras-de-aprovacao.repository.js';
import type { MotivoDaAbertura, SolicitacoesRepository } from '../repositories/solicitacoes.repository.js';
import { retratoDaSolicitacao } from './retrato-da-solicitacao.js';

export interface AberturaDaSolicitacao {
  readonly tituloId: string;
  /** Travada nesta transação (`AlcadaService.regraPara`): o retrato é o da regra viva. */
  readonly regra: RegraGravada;
  readonly motivo: MotivoDaAbertura;
  readonly ator: Ator;
  readonly requisicao: OrigemRequisicao;
}

/** O título cuja aprovação se encerra; a empresa é a do ator. */
export interface EncerramentoDaSolicitacao {
  readonly tituloId: string;
  /** Quem mexeu no título: a auditoria registra a pessoa, com origem `sistema`. */
  readonly ator: Ator;
  readonly requisicao: OrigemRequisicao;
}

/**
 * A solicitação de aprovação do título, na transação de quem chama: a fronteira do módulo de
 * aprovações com o de títulos (P12). Substituir e dispensar entram com a edição (S5.4b).
 */
export class SolicitacoesService {
  constructor(
    private readonly solicitacoes: SolicitacoesRepository,
    private readonly executor: ExecutorDeTransicao,
    private readonly auditor: Auditor,
  ) {}

  /**
   * Abre a solicitação do título com o retrato da regra e audita `aprovacao.abrir` (abrir não é
   * transição). Vem depois do título, das parcelas e do rateio; feche com `conferirCoerencia`.
   */
  async abrir(tx: Tx, pedido: AberturaDaSolicitacao): Promise<void> {
    const { ator, tituloId, regra, motivo } = pedido;
    const { organizacaoId, usuarioId } = ator;
    const id = novoUuidV7();
    const retrato = retratoDaSolicitacao(regra);
    const nova = { id, organizacaoId, tituloId, regraId: regra.id, retrato, motivo };
    const numero = await this.solicitacoes.inserir(tx, nova);
    await this.auditor.registrar(tx, {
      organizacaoId,
      usuarioId,
      acao: 'aprovacao.abrir',
      entidadeTipo: maquinaDaSolicitacaoDeAprovacao.nome,
      entidadeId: id,
      depois: { tituloId, numero, motivo, regraId: regra.id, regraNome: regra.nome },
      origem: pedido.requisicao,
    });
  }

  /** Depois de gravar título e solicitação: o banco confere já que os dois contam a mesma história. */
  async conferirCoerencia(tx: Tx): Promise<void> {
    await this.solicitacoes.conferirCoerencia(tx);
  }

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
