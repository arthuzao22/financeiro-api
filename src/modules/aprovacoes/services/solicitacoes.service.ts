import { maquinaDaSolicitacaoDeAprovacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { PublicadorDeEventos } from '../../../infra/transicoes/portas.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import { EVENTO_APROVACAO_ABERTA, type PayloadDaAprovacaoAberta } from '../eventos/eventos-de-aprovacoes.js';
import type { RegraGravada } from '../repositories/regras-de-aprovacao.repository.js';
import type {
  MotivoDaAbertura,
  SolicitacaoTravada,
  SolicitacoesRepository,
} from '../repositories/solicitacoes.repository.js';
import { retratoDaSolicitacao } from './retrato-da-solicitacao.js';

export interface DependenciasDasSolicitacoes {
  readonly solicitacoes: SolicitacoesRepository;
  readonly executor: ExecutorDeTransicao;
  readonly auditor: Auditor;
  readonly outbox: Pick<PublicadorDeEventos<Tx>, 'publicar'>;
}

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

interface Encerramento {
  readonly pendente: SolicitacaoTravada;
  readonly acao: 'cancelar' | 'substituir' | 'dispensar';
}

/**
 * A solicitação de aprovação do título, na transação de quem chama: a fronteira do módulo de
 * aprovações com o de títulos (P12).
 */
export class SolicitacoesService {
  constructor(private readonly deps: DependenciasDasSolicitacoes) {}

  /**
   * Abre a solicitação do título com o retrato da regra, audita `aprovacao.abrir` e publica
   * `aprovacao.aberta`, que avisa quem aprova (S5.6c): abrir não é transição, o executor não faz isso. Vem
   * depois do título, das parcelas e do rateio; feche com `conferirCoerencia`.
   */
  async abrir(tx: Tx, pedido: AberturaDaSolicitacao): Promise<void> {
    const { ator, tituloId, regra, motivo } = pedido;
    const { organizacaoId, usuarioId } = ator;
    const id = novoUuidV7();
    const retrato = retratoDaSolicitacao(regra);
    const nova = { id, organizacaoId, tituloId, regraId: regra.id, retrato, motivo };
    const numero = await this.deps.solicitacoes.inserir(tx, nova);
    await this.deps.auditor.registrar(tx, {
      organizacaoId,
      usuarioId,
      acao: 'aprovacao.abrir',
      entidadeTipo: maquinaDaSolicitacaoDeAprovacao.nome,
      entidadeId: id,
      depois: { tituloId, numero, motivo, regraId: regra.id, regraNome: regra.nome },
      origem: pedido.requisicao,
    });
    const payload: PayloadDaAprovacaoAberta = { motivo, autorId: usuarioId };
    await this.deps.outbox.publicar(tx, {
      organizacaoId,
      tipo: EVENTO_APROVACAO_ABERTA,
      agregadoTipo: maquinaDaSolicitacaoDeAprovacao.nome,
      agregadoId: id,
      payload,
    });
  }

  /**
   * Reenvio do rejeitado que saiu de toda regra (D61 f): grava a solicitação que já nasce `dispensada` e
   * audita `aprovacao.dispensar`. Sem evento: não há o que aprovar nem houve transição. Antes de o título
   * abrir, e só com o `null` de `DispensaNoReenvioService.regraACumprir`; feche com `conferirCoerencia`.
   */
  async registrarDispensa(tx: Tx, { ator, tituloId, requisicao }: EncerramentoDaSolicitacao): Promise<void> {
    const { organizacaoId, usuarioId } = ator;
    const id = novoUuidV7();
    const motivo = 'reenvio';
    const numero = await this.deps.solicitacoes.inserirDispensada(tx, {
      id,
      organizacaoId,
      tituloId,
      motivo,
    });
    await this.deps.auditor.registrar(tx, {
      organizacaoId,
      usuarioId,
      acao: 'aprovacao.dispensar',
      entidadeTipo: maquinaDaSolicitacaoDeAprovacao.nome,
      entidadeId: id,
      depois: { tituloId, numero, motivo, status: 'dispensada' },
      origem: requisicao,
    });
  }

  /** Depois de gravar título e solicitação: o banco confere já que os dois contam a mesma história. */
  async conferirCoerencia(tx: Tx): Promise<void> {
    await this.deps.solicitacoes.conferirCoerencia(tx);
  }

  /**
   * Título cancelado: a pendente e os pedidos de excesso viram `cancelada` (auditoria
   * `aprovacao.cancelar` e evento, por solicitação); sem pendente, não faz nada. O banco recusa no COMMIT
   * título cancelado com solicitação pendente. Quem chama já travou o título e as parcelas, nessa ordem.
   */
  async cancelar(tx: Tx, pedido: EncerramentoDaSolicitacao): Promise<void> {
    const pendente = await this.travarPendente(tx, pedido);
    if (pendente !== null) await this.encerrar(tx, pedido, { pendente, acao: 'cancelar' });
    await this.encerrarExcessos(tx, pedido);
  }

  /**
   * Os pedidos de excesso de multa e juros pendentes do título viram `cancelada`, com uma auditoria e um
   * evento cada, sem aviso (D76 c); sem nenhum, não faz nada. Na edição sensível, antes de o título mudar:
   * o banco a recusa com qualquer solicitação pendente. Com o título já travado.
   */
  async encerrarExcessos(tx: Tx, { ator, tituloId, requisicao }: EncerramentoDaSolicitacao): Promise<void> {
    const titulo = { organizacaoId: ator.organizacaoId, tituloId };
    await this.deps.executor.executarEmLote(tx, {
      maquina: maquinaDaSolicitacaoDeAprovacao,
      tabela: 'solicitacoes_aprovacao',
      alvos: await this.deps.solicitacoes.travarExcessosPendentes(tx, titulo),
      acao: 'cancelar',
      contexto: null,
      ator,
      origem: 'sistema',
      requisicao,
    });
  }

  /**
   * Edição sensível de título em aprovação que ainda cai numa regra (D60 c), ou regra reaplicada (D61 g):
   * a pendente vira `substituida` (`aprovacao.substituir`). Antes de o título mudar; a nova vem depois, com
   * `abrir`.
   */
  async substituir(tx: Tx, pedido: EncerramentoDaSolicitacao): Promise<void> {
    await this.encerrar(tx, pedido, { pendente: await this.exigirPendente(tx, pedido), acao: 'substituir' });
  }

  /** Edição sensível que tira o título de toda regra (D60 d): vira `dispensada` (`aprovacao.dispensar`). */
  async dispensar(tx: Tx, pedido: EncerramentoDaSolicitacao): Promise<void> {
    await this.encerrar(tx, pedido, { pendente: await this.exigirPendente(tx, pedido), acao: 'dispensar' });
  }

  /**
   * Trava e devolve a pendente. Com o título travado em `aguardando_aprovacao`, o banco garante que ela
   * existe: sem ela é defeito nosso.
   */
  async exigirPendente(tx: Tx, pedido: EncerramentoDaSolicitacao): Promise<SolicitacaoTravada> {
    const pendente = await this.travarPendente(tx, pedido);
    if (pendente === null) throw new Error('Título em aprovação sem solicitação pendente.');
    return pendente;
  }

  private async travarPendente(
    tx: Tx,
    { ator, tituloId }: EncerramentoDaSolicitacao,
  ): Promise<SolicitacaoTravada | null> {
    return this.deps.solicitacoes.travarPendente(tx, { organizacaoId: ator.organizacaoId, tituloId });
  }

  private async encerrar(
    tx: Tx,
    { ator, requisicao }: EncerramentoDaSolicitacao,
    { pendente, acao }: Encerramento,
  ): Promise<void> {
    await this.deps.executor.executar(tx, {
      maquina: maquinaDaSolicitacaoDeAprovacao,
      alvo: { tabela: 'solicitacoes_aprovacao', id: pendente.id },
      versao: pendente.versao,
      acao,
      contexto: null,
      ator,
      origem: 'sistema',
      requisicao,
    });
  }
}
