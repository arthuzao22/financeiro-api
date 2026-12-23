import type { Ator } from '../../../domain/permissoes/ator.js';
import { maquinaDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import {
  ErroConflito,
  ErroNaoEncontrado,
  ErroPermissao,
  ErroTransicao,
} from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { AlcadaService, RegraGravada } from '../../aprovacoes/services/alcada.service.js';
import type { DispensaNoReenvioService } from '../../aprovacoes/services/dispensa-no-reenvio.service.js';
import type { SolicitacoesService } from '../../aprovacoes/services/solicitacoes.service.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import type { TituloDto, TituloMapper } from '../mappers/titulo.mapper.js';
import type { ChaveDoTitulo, DadosDoTitulo, TitulosRepository } from '../repositories/titulos.repository.js';
import type { EntradaReenviarAprovacao } from '../validators/reenviar-aprovacao.validator.js';

export interface DependenciasDoReenvio {
  readonly banco: Banco;
  readonly titulos: TitulosRepository;
  readonly alcada: Pick<AlcadaService, 'regraPara'>;
  readonly dispensa: Pick<DispensaNoReenvioService, 'regraACumprir'>;
  readonly solicitacoes: Pick<SolicitacoesService, 'abrir' | 'registrarDispensa' | 'conferirCoerencia'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'travarProprio'>;
  readonly executor: ExecutorDeTransicao;
  readonly fuso: FusoDaEmpresaRepository;
  readonly mapper: TituloMapper;
  readonly agora: () => Date;
}

export interface PedidoDeReenvio {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: EntradaReenviarAprovacao;
  readonly origem: OrigemRequisicao;
}

const PERMISSAO = 'titulos.editar';

/**
 * Reenviar o título rejeitado (S5.7; RN-12, D61 f, D64 g, n, D67): abre outra solicitação, do 1º nível da
 * regra de hoje, ou, se a correção o tirou de toda regra, registra a dispensa e abre o título. Não exige
 * correção nem zera os impedidos. Travas na ordem da edição: título → regras → vínculo. Recusas, nesta
 * ordem: 404 → 409 `transicao_invalida` → 403 `sem_permissao` → 409 `estado_alterado` → 422 da
 * `DispensaNoReenvioService`.
 */
export class ReenvioDaAprovacaoService {
  constructor(private readonly deps: DependenciasDoReenvio) {}

  async reenviar(pedido: PedidoDeReenvio): Promise<TituloDto> {
    const { ator } = pedido;
    const chave = { organizacaoId: ator.organizacaoId, id: pedido.id };
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const hoje = DataDeNegocio.hoje(this.deps.agora(), await this.deps.fuso.ler(tx, ator.organizacaoId));
      const antes = await this.travarTitulo(tx, chave);
      const regra = await this.conferir(tx, pedido, antes);
      await this.gravarSolicitacao(tx, pedido, regra);
      await this.transicionar(tx, pedido, regra);
      await this.deps.solicitacoes.conferirCoerencia(tx);
      return this.deps.mapper.paraDto(await this.deps.titulos.relerTravado(tx, chave), ator, hoje);
    });
  }

  private async travarTitulo(tx: Tx, chave: ChaveDoTitulo): Promise<DadosDoTitulo> {
    const travado = await this.deps.titulos.travar(tx, chave);
    if (travado === null) throw new ErroNaoEncontrado('Título');
    if (travado.status !== 'rejeitado') {
      throw new ErroTransicao(maquinaDoTitulo.nome, 'reenviar', travado.status);
    }
    return this.deps.titulos.relerTravado(tx, chave);
  }

  /** Trava tudo e só depois recusa. `null` = dispensado. `emAprovacao`: vale mesmo com o módulo desligado. */
  private async conferir(
    tx: Tx,
    { ator, entrada }: PedidoDeReenvio,
    titulo: DadosDoTitulo,
  ): Promise<RegraGravada | null> {
    const { organizacaoId } = ator;
    const alcada = await this.deps.alcada.regraPara(tx, { organizacaoId, titulo, emAprovacao: true });
    const pessoa = await this.deps.vinculos.travarProprio(tx, ator, PERMISSAO);
    if (pessoa?.pode !== true) throw new ErroPermissao('sem_permissao', { permissao: PERMISSAO });
    if (titulo.versao !== entrada.versao) {
      throw new ErroConflito('estado_alterado', { versao: titulo.versao });
    }
    return this.deps.dispensa.regraACumprir(tx, { organizacaoId, tituloId: titulo.id, titulo }, alcada);
  }

  /** Antes do título: o banco só o tira de `rejeitado` com a solicitação nova gravada. */
  private async gravarSolicitacao(
    tx: Tx,
    pedido: PedidoDeReenvio,
    regra: RegraGravada | null,
  ): Promise<void> {
    const { ator, id, origem } = pedido;
    const daAprovacao = { tituloId: id, ator, requisicao: origem };
    if (regra === null) return this.deps.solicitacoes.registrarDispensa(tx, daAprovacao);
    return this.deps.solicitacoes.abrir(tx, { ...daAprovacao, regra, motivo: 'reenvio' });
  }

  private async transicionar(tx: Tx, pedido: PedidoDeReenvio, regra: RegraGravada | null): Promise<void> {
    const { ator, id, entrada, origem } = pedido;
    const passo =
      regra === null
        ? ({ acao: 'dispensar_aprovacao', origem: 'sistema' } as const)
        : ({ acao: 'reenviar', origem: 'painel' } as const);
    await this.deps.executor.executar(tx, {
      maquina: maquinaDoTitulo,
      alvo: { tabela: 'titulos', id },
      versao: entrada.versao,
      ...passo,
      // Título rejeitado nunca teve baixa: só o aberto aceita.
      contexto: { temBaixas: false },
      ator,
      requisicao: origem,
    });
  }
}
