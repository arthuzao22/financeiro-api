import type { Ator } from '../../../domain/permissoes/ator.js';
import { maquinaDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import { maquinaDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import { ErroConflito, ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import { apararJustificativa } from '../../../shared/validators/justificativa.js';
import type { SolicitacoesService } from '../../aprovacoes/services/solicitacoes.service.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import type { TituloDto, TituloMapper } from '../mappers/titulo.mapper.js';
import type { ParcelasRepository, ParcelaTravada } from '../repositories/parcelas.repository.js';
import type { ChaveDoTitulo, DadosDoTitulo, TitulosRepository } from '../repositories/titulos.repository.js';
import type { EntradaCancelarTitulo } from '../validators/cancelar-titulo.validator.js';

export interface DependenciasDoCancelamento {
  readonly banco: Banco;
  readonly titulos: TitulosRepository;
  readonly parcelas: ParcelasRepository;
  /** O único caminho para mudar status: título e parcelas, com auditoria e outbox (RN-18). */
  readonly executor: ExecutorDeTransicao;
  /** Encerra a aprovação pendente do título (S5.2). */
  readonly solicitacoes: SolicitacoesService;
  readonly fuso: FusoDaEmpresaRepository;
  readonly mapper: TituloMapper;
  readonly agora: () => Date;
}

export interface PedidoDeCancelamentoDoTitulo {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: EntradaCancelarTitulo;
  readonly origem: OrigemRequisicao;
}

/** O cancelamento dentro da transação, com o título e as parcelas não canceladas travados. */
interface EmCurso {
  readonly tx: Tx;
  readonly pedido: PedidoDeCancelamentoDoTitulo;
  readonly chave: ChaveDoTitulo;
  readonly parcelas: readonly ParcelaTravada[];
}

/**
 * Cancelar o título (`POST /titulos/:id/cancelar`, S4.7, D57; RN-05, RN-07a, RN-17, RN-18). Uma
 * transação `comTenant`: título travado `FOR NO KEY UPDATE` (404) → versão (409 `estado_alterado`)
 * → parcelas não canceladas `FOR UPDATE` por id (a ordem das travas da edição e das baixas) →
 * `maquinaDoTitulo.cancelar` pelo executor: estado (409 `transicao_invalida` em liquidado ou
 * cancelado), `semBaixasGuard` (422 `titulo_com_baixas`), justificativa (422
 * `justificativa_obrigatoria`) → título `cancelado` com `cancelado_motivo` e versão +1 → parcelas
 * (todas abertas, já que sem baixa) `cancelada` em lote → solicitação de aprovação pendente, se
 * houver, travada por último e `cancelada`. Auditoria `titulo.cancelar` (com a justificativa),
 * `parcela.cancelar` por parcela e `aprovacao.cancelar`, e um evento por linha, na mesma transação. Rateio,
 * data programada e conta prevista ficam como estão (histórico); sem movimentação, sem efeito em
 * saldo. Cancelado não ocupa mais a linha digitável (o índice da RN-07a ignora cancelado).
 */
export class CancelamentoDeTituloService {
  constructor(private readonly deps: DependenciasDoCancelamento) {}

  async cancelar(pedido: PedidoDeCancelamentoDoTitulo): Promise<TituloDto> {
    const { ator } = pedido;
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const hoje = DataDeNegocio.hoje(this.deps.agora(), await this.deps.fuso.ler(tx, ator.organizacaoId));
      const emCurso = await this.travar(tx, pedido);
      await this.cancelarTitulo(emCurso);
      await this.cancelarParcelas(emCurso);
      await this.encerrarAprovacao(emCurso);
      return this.deps.mapper.paraDto(await this.reler(emCurso), ator, hoje);
    });
  }

  /** Título (FOR NO KEY UPDATE) → versão → parcelas não canceladas (FOR UPDATE, por id). */
  private async travar(tx: Tx, pedido: PedidoDeCancelamentoDoTitulo): Promise<EmCurso> {
    const chave = { organizacaoId: pedido.ator.organizacaoId, id: pedido.id };
    const travado = await this.deps.titulos.travar(tx, chave);
    if (travado === null) throw new ErroNaoEncontrado('Título');
    if (travado.versao !== pedido.entrada.versao) {
      throw new ErroConflito('estado_alterado', { versao: travado.versao });
    }
    const parcelas = await this.deps.parcelas.travarDoTitulo(tx, chave);
    return { tx, pedido, chave, parcelas };
  }

  /** A máquina confere estado, permissão, baixas e justificativa antes de gravar (nessa ordem). */
  private async cancelarTitulo(emCurso: EmCurso): Promise<void> {
    const { tx, pedido, chave, parcelas } = emCurso;
    const { justificativa, versao } = pedido.entrada;
    await this.deps.executor.executar(tx, {
      maquina: maquinaDoTitulo,
      alvo: { tabela: 'titulos', id: chave.id },
      versao,
      acao: 'cancelar',
      contexto: { temBaixas: parcelas.some((parcela) => parcela.comBaixa) },
      ator: pedido.ator,
      origem: 'painel',
      ...(justificativa === undefined ? {} : { justificativa }),
      requisicao: pedido.origem,
      campos: { cancelado_motivo: apararJustificativa(justificativa) },
    });
  }

  /** D57 (c): as parcelas não canceladas, pelo executor em lote (como a edição da S4.5). */
  private async cancelarParcelas(emCurso: EmCurso): Promise<void> {
    const { tx, pedido, parcelas } = emCurso;
    await this.deps.executor.executarEmLote(tx, {
      maquina: maquinaDaParcela,
      tabela: 'parcelas',
      alvos: parcelas.map(({ id, versao }) => ({ id, versao })),
      acao: 'cancelar',
      contexto: null,
      ator: pedido.ator,
      origem: 'sistema',
      requisicao: pedido.origem,
    });
  }

  /** A pendente do título, se houver, por último na ordem das travas (título → parcelas → solicitação). */
  private async encerrarAprovacao({ tx, pedido, chave }: EmCurso): Promise<void> {
    const { ator, origem } = pedido;
    await this.deps.solicitacoes.cancelar(tx, { tituloId: chave.id, ator, requisicao: origem });
  }

  private async reler(emCurso: EmCurso): Promise<DadosDoTitulo> {
    const dados = await this.deps.titulos.obterCompleto(emCurso.tx, emCurso.chave);
    if (dados === null) throw new Error('Título travado não encontrado na mesma transação.');
    return dados;
  }
}
