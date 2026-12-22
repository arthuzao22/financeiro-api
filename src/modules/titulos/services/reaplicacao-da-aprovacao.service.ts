import type { Ator } from '../../../domain/permissoes/ator.js';
import { maquinaDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import {
  ErroConflito,
  ErroNaoEncontrado,
  ErroPermissao,
  ErroRegra,
  ErroTransicao,
} from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { AlcadaService, RegraGravada } from '../../aprovacoes/services/alcada.service.js';
import type { SolicitacoesService } from '../../aprovacoes/services/solicitacoes.service.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import type { TituloDto, TituloMapper } from '../mappers/titulo.mapper.js';
import type { ChaveDoTitulo, DadosDoTitulo, TitulosRepository } from '../repositories/titulos.repository.js';
import type { EntradaReaplicarAprovacao } from '../validators/reaplicar-aprovacao.validator.js';

export interface DependenciasDaReaplicacao {
  readonly banco: Banco;
  readonly titulos: TitulosRepository;
  readonly alcada: Pick<AlcadaService, 'regraPara'>;
  readonly solicitacoes: SolicitacoesService;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'travarProprio'>;
  readonly fuso: FusoDaEmpresaRepository;
  readonly mapper: TituloMapper;
  readonly auditor: Auditor;
  readonly agora: () => Date;
}

export interface PedidoDeReaplicacao {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: EntradaReaplicarAprovacao;
  readonly origem: OrigemRequisicao;
}

const PERMISSAO = 'aprovacoes.configurar';

/**
 * Reaplicar a regra de aprovação ao título aguardando (S5.5d; RN-09, RN-18, D61 g, D65 a, b). A pendente é
 * substituída por outra, da regra que vale hoje e do 1º nível, mesmo que a regra seja a mesma. O título
 * não muda: nem versão, nem editores impedidos. Travas na ordem da edição: título → regras → solicitação
 * → vínculo. Recusas, nesta ordem: 404 → 409 `transicao_invalida` → 403 `sem_permissao` → 409
 * `estado_alterado` → 422 `sem_regra_aplicavel` (senão bastaria desativar a regra para abrir o título).
 */
export class ReaplicacaoDaAprovacaoService {
  constructor(private readonly deps: DependenciasDaReaplicacao) {}

  async reaplicar(pedido: PedidoDeReaplicacao): Promise<TituloDto> {
    const { ator } = pedido;
    const chave = { organizacaoId: ator.organizacaoId, id: pedido.id };
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const hoje = DataDeNegocio.hoje(this.deps.agora(), await this.deps.fuso.ler(tx, ator.organizacaoId));
      const antes = await this.travarTitulo(tx, chave);
      const regra = await this.conferir(tx, pedido, antes);
      await this.trocarSolicitacao(tx, pedido, regra);
      await this.auditar(tx, pedido, { antes, regra });
      return this.deps.mapper.paraDto(await this.reler(tx, chave), ator, hoje);
    });
  }

  private async travarTitulo(tx: Tx, chave: ChaveDoTitulo): Promise<DadosDoTitulo> {
    const travado = await this.deps.titulos.travar(tx, chave);
    if (travado === null) throw new ErroNaoEncontrado('Título');
    if (travado.status !== 'aguardando_aprovacao') {
      throw new ErroTransicao(maquinaDoTitulo.nome, 'reaplicar_aprovacao', travado.status);
    }
    return this.reler(tx, chave);
  }

  /** Trava tudo e só depois recusa. O título em aprovação segue sob as regras com o módulo desligado. */
  private async conferir(tx: Tx, pedido: PedidoDeReaplicacao, titulo: DadosDoTitulo): Promise<RegraGravada> {
    const { ator, entrada, origem } = pedido;
    const { organizacaoId } = ator;
    const { regra } = await this.deps.alcada.regraPara(tx, { organizacaoId, titulo, emAprovacao: true });
    const daAprovacao = { tituloId: titulo.id, ator, requisicao: origem };
    const pendente = await this.deps.solicitacoes.exigirPendente(tx, daAprovacao);
    const pessoa = await this.deps.vinculos.travarProprio(tx, ator, PERMISSAO);
    if (pessoa?.pode !== true) throw new ErroPermissao('sem_permissao', { permissao: PERMISSAO });
    // Sem detalhes: a resposta é a mesma para versão velha, solicitação antiga ou de outro título.
    if (pendente.id !== entrada.solicitacaoId || pendente.versao !== entrada.versao) {
      throw new ErroConflito('estado_alterado');
    }
    if (regra === null) throw new ErroRegra('sem_regra_aplicavel');
    return regra;
  }

  private async trocarSolicitacao(tx: Tx, pedido: PedidoDeReaplicacao, regra: RegraGravada): Promise<void> {
    const { ator, id, origem } = pedido;
    const daAprovacao = { tituloId: id, ator, requisicao: origem };
    await this.deps.solicitacoes.substituir(tx, daAprovacao);
    await this.deps.solicitacoes.abrir(tx, { ...daAprovacao, regra, motivo: 'reaplicacao' });
    await this.deps.solicitacoes.conferirCoerencia(tx);
  }

  private async auditar(
    tx: Tx,
    { ator, entrada, origem }: PedidoDeReaplicacao,
    { antes, regra }: { readonly antes: DadosDoTitulo; readonly regra: RegraGravada },
  ): Promise<void> {
    const { solicitacaoId } = entrada;
    const anterior = antes.aprovacao?.regra;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: 'titulo.reaplicar_aprovacao',
      entidadeTipo: maquinaDoTitulo.nome,
      entidadeId: antes.id,
      antes: { solicitacaoId, regraId: anterior?.id ?? null, regraNome: anterior?.nome ?? null },
      depois: { regraId: regra.id, regraNome: regra.nome, regraVersao: regra.versao },
      origem,
    });
  }

  private async reler(tx: Tx, chave: ChaveDoTitulo): Promise<DadosDoTitulo> {
    const dados = await this.deps.titulos.obterCompleto(tx, chave);
    if (dados === null) throw new Error('Título travado não encontrado na mesma transação.');
    return dados;
  }
}
