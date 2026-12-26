import { valorDoExcesso, type ExcessoPedido } from '../../../domain/aprovacoes/excesso-pedido.js';
import { mesmaAlcada } from '../../../domain/aprovacoes/mesma-alcada.js';
import { maquinaDaSolicitacaoDeAprovacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import {
  totalComPedidos,
  type EncargosDeOutraParcela,
} from '../../../domain/aprovacoes/total-com-pedidos.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type {
  AlcadaDoExcesso,
  PedidosDeExcessoRepository,
  TetosPorParcela,
} from '../repositories/pedidos-de-excesso.repository.js';
import type {
  SolicitacaoLida,
  SolicitacaoTravada,
  SolicitacoesRepository,
} from '../repositories/solicitacoes.repository.js';
import type { AlcadaService, TituloNaAlcada } from './alcada.service.js';
import type { RegistroDaAbertura } from './registro-da-abertura.js';
import { retratoDaSolicitacao } from './retrato-da-solicitacao.js';

export type { SolicitacaoLida };

export interface DependenciasDaAberturaDeExcesso {
  readonly alcada: Pick<AlcadaService, 'regraDoExcesso'>;
  readonly pedidos: Pick<
    PedidosDeExcessoRepository,
    | 'tetosVigentes'
    | 'tetosPendentes'
    | 'travarPendente'
    | 'alcadaDaUltimaAprovacao'
    | 'quemPediu'
    | 'inserir'
  >;
  readonly solicitacoes: Pick<SolicitacoesRepository, 'ler' | 'conferirCoerencia'>;
  readonly executor: Pick<ExecutorDeTransicao, 'executar'>;
  readonly abertura: Pick<RegistroDaAbertura, 'registrar'>;
}

/** Multa e juros já pagos (sem os estornados) em outra parcela não cancelada do título. */
export interface EncargosPagos {
  readonly parcelaId: string;
  readonly pagos: Dinheiro;
}

/** O pedido com o título, as parcelas e a conta já travados. */
export interface PedidoNaParcela {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly parcelaId: string;
  readonly titulo: TituloNaAlcada;
  /** O título tem `aprovado_em`. */
  readonly aprovado: boolean;
  readonly valores: ExcessoPedido;
  readonly outras: readonly EncargosPagos[];
}

export interface PedidoPreparado {
  readonly pedido: PedidoNaParcela;
  readonly alcada: AlcadaDoExcesso;
  readonly pendente: SolicitacaoTravada | null;
}

export interface AutoriaDoPedido {
  readonly ator: Ator;
  readonly requisicao: OrigemRequisicao;
}

export interface PedidoAberto {
  /** `false` = já havia um pedido igual, e é ele que volta (D74 c, D76 b, D77 b). */
  readonly nova: boolean;
  readonly solicitacao: SolicitacaoLida;
}

const tetoDa = (parcelaId: string, tetos: TetosPorParcela): Dinheiro =>
  tetos.get(parcelaId) ?? Dinheiro.zero();

/**
 * Abrir o pedido de excesso de multa e juros de uma parcela (S6.4e3; D74 a D77), na transação de quem chama.
 * Em dois passos, para a trava do vínculo caber no meio: `preparar` só trava e lê; `abrirOuDevolver` grava. O
 * título não muda. Se ninguém puder decidir, o pedido abre do mesmo jeito e o aviso vai aos administradores
 * (D61 g, D73).
 */
export class AberturaDeExcessoService {
  constructor(private readonly deps: DependenciasDaAberturaDeExcesso) {}

  /** Módulo → regras → pedido pendente da parcela: depois, só a trava do vínculo. */
  async preparar(tx: Tx, pedido: PedidoNaParcela): Promise<PedidoPreparado> {
    const alcada = await this.quemDecide(tx, pedido);
    const pendente = await this.deps.pedidos.travarPendente(tx, pedido);
    return { pedido, alcada, pendente };
  }

  /**
   * Com o mesmo teto e a mesma alçada, devolve o pedido pendente, sem gravar. Senão substitui o pendente, se
   * houver, e abre outro, com auditoria `aprovacao.abrir` e evento `aprovacao.aberta`.
   */
  async abrirOuDevolver(tx: Tx, preparado: PedidoPreparado, autoria: AutoriaDoPedido): Promise<PedidoAberto> {
    const { pedido, pendente } = preparado;
    if (pendente !== null) {
      const atual = await this.ler(tx, pedido.organizacaoId, pendente.id);
      if (this.ehOMesmo(atual, preparado)) return { nova: false, solicitacao: atual };
      await this.substituir(tx, pendente, autoria);
    }
    const id = await this.abrir(tx, preparado, autoria);
    await this.deps.solicitacoes.conferirCoerencia(tx);
    return { nova: true, solicitacao: await this.ler(tx, pedido.organizacaoId, id) };
  }

  /** A regra do total com encargos ou, no título aprovado sem regra que valha, a cópia da aprovação dele. */
  private async quemDecide(tx: Tx, pedido: PedidoNaParcela): Promise<AlcadaDoExcesso> {
    const { organizacaoId, titulo, aprovado } = pedido;
    const total = await this.totalDo(tx, pedido);
    const regra = await this.deps.alcada.regraDoExcesso(tx, { organizacaoId, titulo, total, aprovado });
    if (regra !== null) {
      return { regra, niveis: regra.niveis, retrato: JSON.stringify(retratoDaSolicitacao(regra)) };
    }
    const daAprovacao = aprovado ? await this.deps.pedidos.alcadaDaUltimaAprovacao(tx, pedido) : null;
    // Sem aprovação, o limite só recusa por uma regra, que segue travada; aprovado, o banco garante a
    // solicitação.
    if (daAprovacao === null) throw new Error('Pedido de excesso sem regra nem aprovação anterior.');
    return daAprovacao;
  }

  private async totalDo(tx: Tx, pedido: PedidoNaParcela): Promise<Dinheiro> {
    const { organizacaoId, tituloId } = pedido;
    const vigentes = await this.deps.pedidos.tetosVigentes(tx, { organizacaoId, tituloIds: [tituloId] });
    const pendentes = await this.deps.pedidos.tetosPendentes(tx, pedido);
    const outras = pedido.outras.map(({ parcelaId, pagos }): EncargosDeOutraParcela => ({
      pagos,
      tetoVigente: tetoDa(parcelaId, vigentes),
      tetoPendente: tetoDa(parcelaId, pendentes),
    }));
    const { titulo, valores } = pedido;
    return totalComPedidos({ valorDoTitulo: titulo.valorTotal, teto: valores.teto, outras });
  }

  private ehOMesmo({ excesso, alcada }: SolicitacaoLida, preparado: PedidoPreparado): boolean {
    if (excesso === null || alcada === null) return false;
    return excesso.teto.igual(preparado.pedido.valores.teto) && mesmaAlcada(alcada, preparado.alcada);
  }

  private async abrir(
    tx: Tx,
    { pedido, alcada }: PedidoPreparado,
    { ator, requisicao }: AutoriaDoPedido,
  ): Promise<string> {
    const { organizacaoId, tituloId, parcelaId, valores } = pedido;
    const { usuarioId } = ator.noBanco();
    const id = novoUuidV7();
    const outros = await this.deps.pedidos.quemPediu(tx, { organizacaoId, tituloId, parcelaId, usuarioId });
    const solicitantes = [...outros, usuarioId];
    const novo = { id, organizacaoId, tituloId, parcelaId, alcada, valores, solicitantes };
    const numero = await this.deps.pedidos.inserir(tx, novo);
    const detalhes = {
      parcelaId,
      previsto: valores.previsto.paraDecimal(),
      limite: valores.limite.paraDecimal(),
      teto: valores.teto.paraDecimal(),
      excesso: valorDoExcesso(valores).paraDecimal(),
    };
    const aberta = { id, numero, tituloId, motivo: 'excesso_na_baixa', regra: alcada.regra } as const;
    await this.deps.abertura.registrar(tx, { ...aberta, ator, requisicao, detalhes });
    return id;
  }

  private async substituir(
    tx: Tx,
    pendente: SolicitacaoTravada,
    { ator, requisicao }: AutoriaDoPedido,
  ): Promise<void> {
    await this.deps.executor.executar(tx, {
      maquina: maquinaDaSolicitacaoDeAprovacao,
      alvo: { tabela: 'solicitacoes_aprovacao', id: pendente.id },
      versao: pendente.versao,
      acao: 'substituir',
      contexto: null,
      ator,
      origem: 'sistema',
      requisicao,
    });
  }

  private async ler(tx: Tx, organizacaoId: string, id: string): Promise<SolicitacaoLida> {
    const [lida] = await this.deps.solicitacoes.ler(tx, { organizacaoId, ids: [id] });
    if (lida === undefined) throw new Error('Pedido de excesso não encontrado na própria transação.');
    return lida;
  }
}
