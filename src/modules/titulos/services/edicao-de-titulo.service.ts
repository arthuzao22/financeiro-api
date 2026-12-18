import type { Ator } from '../../../domain/permissoes/ator.js';
import { statusAceitaEdicao } from '../../../domain/titulos/acoes-do-titulo.js';
import { exigirLinhaCoerente } from '../../../domain/titulos/coerencia-da-linha.js';
import { planejarEdicao, type PlanoDeEdicao } from '../../../domain/titulos/edicao-do-titulo.js';
import { LinhaDigitavel } from '../../../domain/titulos/linha-digitavel.js';
import { maquinaDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { ConjuntoDeRegras } from '../../../shared/validators/conjunto-de-regras.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import type { PossiveisDuplicidades, TituloDto, TituloMapper } from '../mappers/titulo.mapper.js';
import type { ParcelasRepository } from '../repositories/parcelas.repository.js';
import type { RateiosRepository } from '../repositories/rateios.repository.js';
import type { ChaveDoTitulo, DadosDoTitulo, TitulosRepository } from '../repositories/titulos.repository.js';
import type { ContextoDasReferencias } from '../regras/contexto-das-referencias.js';
import type { EntradaEditarTitulo } from '../validators/editar-titulo.validator.js';
import { existentesConfirmadas, justificativaDaConfirmacao } from './confirmacao-de-duplicidade.js';
import { gravandoSemCorrida, traduzindoConflitosDoTitulo } from './conflitos-do-titulo.js';
import type { DuplicidadeDeTituloService } from './duplicidade-de-titulo.service.js';
import { contextoDaEdicao } from './referencias-da-edicao.js';
import { retratoDaConfirmacao, retratoDaEdicao, type Retrato } from './retratos-do-titulo.js';

export interface DependenciasDaEdicao {
  readonly banco: Banco;
  readonly titulos: TitulosRepository;
  readonly parcelas: ParcelasRepository;
  readonly rateios: RateiosRepository;
  /** Pessoa → categorias → centros → conta: a ordem das travas (depois do título e das parcelas). */
  readonly regras: ConjuntoDeRegras<ContextoDasReferencias>;
  readonly duplicidade: DuplicidadeDeTituloService;
  /** Cancela as parcelas que saem (o único caminho para mudar status). */
  readonly executor: ExecutorDeTransicao;
  readonly fuso: FusoDaEmpresaRepository;
  readonly mapper: TituloMapper;
  readonly auditor: Auditor;
  readonly agora: () => Date;
}

export interface PedidoDeEdicaoDoTitulo {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: EntradaEditarTitulo;
  readonly origem: OrigemRequisicao;
}

/** O pedido já conferido fora da transação. */
interface Edicao {
  readonly pedido: PedidoDeEdicaoDoTitulo;
  readonly chave: ChaveDoTitulo;
  /** Aparada; nula sem `confirmarDuplicidade`. */
  readonly justificativa: string | null;
}

/** A edição dentro da transação, com o título travado e o plano. */
interface EmCurso {
  readonly tx: Tx;
  readonly edicao: Edicao;
  readonly antes: DadosDoTitulo;
  readonly plano: PlanoDeEdicao;
}

const ENTIDADE = 'titulo';
const SEM_EXISTENTES: PossiveisDuplicidades = { existentes: [], haMais: false };

const estadoAlterado = (): ErroConflito => new ErroConflito('estado_alterado');

/** D54 (i): relê a linha (DVs, hoje da empresa) e confere com a parcela única, quando pedido. */
function conferirLinha(plano: PlanoDeEdicao, hoje: DataDeNegocio): void {
  const { digitos, aConferir } = plano.linha;
  if (!aConferir || digitos === null) return;
  const linha = LinhaDigitavel.ler(digitos, hoje);
  for (const parcela of [...plano.mantidas, ...plano.novas]) exigirLinhaCoerente(linha, parcela);
}

/**
 * Edição do título (`docs/03` S4.5, D54). Uma transação `comTenant`: título travado (404, 409
 * versão, 422 não editável) → parcelas travadas (422 com baixa) → plano puro (422 do domínio; sem
 * mudança devolve o atual sem gravar) → linha (422) → referências novas (422) → RN-07a (409) →
 * RN-07b (422 sem confirmação) → título, parcelas que saem (executor, `parcela.cancelar`),
 * mantidas, novas e rateio → número único das ativas → auditoria `titulo.editar` (e
 * `titulo.confirmar_duplicidade` quando confirmou) na mesma transação (RN-18).
 */
export class EdicaoDeTituloService {
  constructor(private readonly deps: DependenciasDaEdicao) {}

  async editar(pedido: PedidoDeEdicaoDoTitulo): Promise<TituloDto> {
    const { ator } = pedido;
    const edicao: Edicao = {
      pedido,
      chave: { organizacaoId: ator.organizacaoId, id: pedido.id },
      justificativa: justificativaDaConfirmacao(ator, pedido.entrada),
    };
    return traduzindoConflitosDoTitulo(async () =>
      this.deps.banco.comTenant(ator.noBanco(), async (tx) => this.editarNa(tx, edicao)),
    );
  }

  private async editarNa(tx: Tx, edicao: Edicao): Promise<TituloDto> {
    const { ator } = edicao.pedido;
    const hoje = DataDeNegocio.hoje(this.deps.agora(), await this.deps.fuso.ler(tx, ator.organizacaoId));
    const antes = await this.travar(tx, edicao);
    const plano = planejarEdicao(antes, edicao.pedido.entrada);
    if (plano === null) return this.deps.mapper.paraDto(antes, ator, hoje);
    const emCurso: EmCurso = { tx, edicao, antes, plano };
    conferirLinha(plano, hoje);
    await this.conferirReferencias(emCurso);
    const possiveis = await this.possiveisDuplicidades(emCurso);
    await gravandoSemCorrida(async () => this.gravar(emCurso));
    const depois = await this.reler(tx, edicao.chave);
    await this.auditar(emCurso, depois, possiveis);
    return this.deps.mapper.paraDto(depois, ator, hoje);
  }

  /** Título (FOR NO KEY UPDATE) → versão → status → parcelas (FOR UPDATE) → sem baixa → leitura. */
  private async travar(tx: Tx, edicao: Edicao): Promise<DadosDoTitulo> {
    const { chave } = edicao;
    const travado = await this.deps.titulos.travar(tx, chave);
    if (travado === null) throw new ErroNaoEncontrado('Título');
    if (travado.versao !== edicao.pedido.entrada.versao) {
      throw new ErroConflito('estado_alterado', { versao: travado.versao });
    }
    const { status } = travado;
    if (!statusAceitaEdicao(status)) throw new ErroRegra('titulo_nao_editavel', { status });
    const parcelas = await this.deps.parcelas.travarDoTitulo(tx, chave);
    if (parcelas.some((parcela) => parcela.comBaixa)) throw new ErroRegra('titulo_com_baixas');
    return this.reler(tx, chave);
  }

  /** D54 (h) e RN-07a: só o que entra de novo; a linha só quando muda para outro valor. */
  private async conferirReferencias(emCurso: EmCurso): Promise<void> {
    const { tx, edicao, antes, plano } = emCurso;
    const { organizacaoId } = edicao.chave;
    const contaPedida = edicao.pedido.entrada.contaPrevistaId;
    await this.deps.regras.verificar(contextoDaEdicao(tx, { organizacaoId, antes, plano, contaPedida }));
    const { digitos, mudou } = plano.linha;
    if (mudou && digitos !== null) await this.deps.duplicidade.conferirLinha(tx, organizacaoId, digitos);
  }

  /** D54 (j): os pares da edição contra os outros títulos do mesmo tipo e da pessoa final. */
  private async possiveisDuplicidades(emCurso: EmCurso): Promise<PossiveisDuplicidades | null> {
    const { tx, edicao, antes, plano } = emCurso;
    const possiveis =
      plano.pares.length === 0
        ? SEM_EXISTENTES
        : await this.deps.duplicidade.possiveis(tx, {
            organizacaoId: edicao.chave.organizacaoId,
            tipo: antes.tipo,
            pessoaId: plano.campos.pessoaId,
            pares: plano.pares,
            excetoTituloId: antes.id,
          });
    const { ator } = edicao.pedido;
    return existentesConfirmadas(possiveis, edicao.justificativa, { ator, mapper: this.deps.mapper });
  }

  /** Título → parcelas que saem → mantidas → novas → rateio → número único das ativas. */
  private async gravar(emCurso: EmCurso): Promise<void> {
    const { tx, edicao, antes, plano } = emCurso;
    const { chave } = edicao;
    const alteracao = { chave, versaoLida: antes.versao, campos: plano.campos, valorTotal: plano.valorTotal };
    if (!(await this.deps.titulos.atualizar(tx, alteracao))) throw estadoAlterado();
    await this.cancelarAsQueSaem(emCurso);
    await this.atualizarMantidas(emCurso);
    if (plano.novas.length > 0) {
      await this.deps.parcelas.inserirLote(tx, {
        organizacaoId: chave.organizacaoId,
        tituloId: chave.id,
        parcelas: plano.novas,
        contaPrevistaId: plano.contaDasNovas,
        encargos: plano.encargos,
      });
    }
    await this.trocarRateio(emCurso);
    await this.deps.parcelas.conferirNumeroUnico(tx);
  }

  /**
   * D54 (c): as parcelas que saem são canceladas pelo executor, em lote (uma auditoria
   * `parcela.cancelar` e um evento do outbox por parcela).
   */
  private async cancelarAsQueSaem(emCurso: EmCurso): Promise<void> {
    const { ator, origem } = emCurso.edicao.pedido;
    await this.deps.executor.executarEmLote(emCurso.tx, {
      maquina: maquinaDaParcela,
      tabela: 'parcelas',
      alvos: emCurso.plano.canceladas,
      acao: 'cancelar',
      contexto: null,
      ator,
      origem: 'sistema',
      requisicao: origem,
    });
  }

  /** Só as que mudaram; contagem diferente = outra escrita na parcela → 409. */
  private async atualizarMantidas(emCurso: EmCurso): Promise<void> {
    const { tx, edicao, plano } = emCurso;
    const parcelas = plano.mantidas.filter((mantida) => mantida.mudou);
    if (parcelas.length === 0) return;
    const lote = { titulo: edicao.chave, parcelas, encargos: plano.encargos };
    if ((await this.deps.parcelas.atualizarLote(tx, lote)) !== parcelas.length) throw estadoAlterado();
  }

  /** D51 (1), D54 (e): o rateio que mudou é trocado inteiro (ids em ordem: a ordem do corpo fica). */
  private async trocarRateio(emCurso: EmCurso): Promise<void> {
    const { tx, edicao, plano } = emCurso;
    if (plano.rateio === null) return;
    const { chave } = edicao;
    await this.deps.rateios.apagarDoTitulo(tx, chave);
    await this.deps.rateios.inserirLote(tx, {
      organizacaoId: chave.organizacaoId,
      tituloId: chave.id,
      rateio: plano.rateio,
    });
  }

  private async reler(tx: Tx, chave: ChaveDoTitulo): Promise<DadosDoTitulo> {
    const dados = await this.deps.titulos.obterCompleto(tx, chave);
    if (dados === null) throw new Error('Título travado não encontrado na mesma transação.');
    return dados;
  }

  /** `titulo.editar` (D54) e, se confirmou, `titulo.confirmar_duplicidade` (RN-18). */
  private async auditar(
    emCurso: EmCurso,
    depois: DadosDoTitulo,
    possiveis: PossiveisDuplicidades | null,
  ): Promise<void> {
    const { edicao, antes, plano } = emCurso;
    const { justificativa } = edicao;
    const parcelasCanceladas = plano.canceladas.map((parcela) => parcela.id);
    const confirmouDuplicidade = justificativa !== null;
    const retrato = retratoDaEdicao({ antes, depois, parcelasCanceladas, confirmouDuplicidade });
    await this.registrar(emCurso, { acao: 'titulo.editar', ...retrato });
    if (justificativa === null || possiveis === null) return;
    const confirmacao = retratoDaConfirmacao(justificativa, possiveis);
    await this.registrar(emCurso, { acao: 'titulo.confirmar_duplicidade', depois: confirmacao });
  }

  private async registrar(
    emCurso: EmCurso,
    registro: { readonly acao: string; readonly antes?: Retrato; readonly depois: Retrato },
  ): Promise<void> {
    const { ator, origem } = emCurso.edicao.pedido;
    await this.deps.auditor.registrar(emCurso.tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: registro.acao,
      entidadeTipo: ENTIDADE,
      entidadeId: emCurso.edicao.chave.id,
      ...(registro.antes === undefined ? {} : { antes: registro.antes }),
      depois: registro.depois,
      origem,
    });
  }
}
