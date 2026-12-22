import type { Ator } from '../../../domain/permissoes/ator.js';
import { exigirLinhaCoerente } from '../../../domain/titulos/coerencia-da-linha.js';
import { LinhaDigitavel } from '../../../domain/titulos/linha-digitavel.js';
import type { StatusDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { montarTituloNovo, type TituloNovo } from '../../../domain/titulos/titulo-novo.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { ConjuntoDeRegras } from '../../../shared/validators/conjunto-de-regras.js';
import type {
  AlcadaService,
  RegraGravada,
  ResultadoDaAlcada,
} from '../../aprovacoes/services/alcada.service.js';
import type { SolicitacoesService } from '../../aprovacoes/services/solicitacoes.service.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import type { PossiveisDuplicidades, TituloDto, TituloMapper } from '../mappers/titulo.mapper.js';
import type { ParcelasRepository } from '../repositories/parcelas.repository.js';
import type { RateiosRepository } from '../repositories/rateios.repository.js';
import type { DadosDoTitulo, TitulosRepository } from '../repositories/titulos.repository.js';
import type { ContextoDasReferencias } from '../regras/contexto-das-referencias.js';
import type { EntradaCriarTitulo } from '../validators/criar-titulo.validator.js';
import { existentesConfirmadas, justificativaDaConfirmacao } from './confirmacao-de-duplicidade.js';
import { traduzindoConflitosDoTitulo } from './conflitos-do-titulo.js';
import type { DuplicidadeDeTituloService } from './duplicidade-de-titulo.service.js';
import { retratoDaConfirmacao, retratoDaCriacao, type Retrato } from './retratos-do-titulo.js';

export interface DependenciasTitulos {
  readonly banco: Banco;
  readonly titulos: TitulosRepository;
  readonly parcelas: ParcelasRepository;
  readonly rateios: RateiosRepository;
  /** Pessoa → categorias → centros → conta: a ordem das travas (D52 j). */
  readonly regras: ConjuntoDeRegras<ContextoDasReferencias>;
  readonly duplicidade: DuplicidadeDeTituloService;
  /** Qual regra de aprovação o título precisa cumprir (S5.4, RN-09). */
  readonly alcada: AlcadaService;
  readonly solicitacoes: SolicitacoesService;
  readonly fuso: FusoDaEmpresaRepository;
  readonly mapper: TituloMapper;
  readonly auditor: Auditor;
  readonly agora: () => Date;
}

export interface PedidoDeCriacao {
  readonly ator: Ator;
  readonly entrada: EntradaCriarTitulo;
  readonly origem: OrigemRequisicao;
}

/** O pedido já conferido fora da transação. */
interface Criacao {
  readonly pedido: PedidoDeCriacao;
  readonly novo: TituloNovo;
  /** Aparada; nula sem `confirmarDuplicidade`. */
  readonly justificativa: string | null;
}

/** O que sai das conferências para a gravação. */
interface Conferida {
  readonly linha: LinhaDigitavel | null;
  /** Com regra (RN-09), travada, o título nasce aguardando aprovação; sem, nasce aberto. */
  readonly alcada: ResultadoDaAlcada;
}

const ENTIDADE = 'titulo';

const semRepetir = (ids: readonly (string | null)[]): string[] =>
  [...new Set(ids)].filter((id): id is string => id !== null);

/** D52 (d): a linha é lida no "hoje" da empresa e confere com a parcela única (o validator garante uma). */
function lerLinha(criacao: Criacao, hoje: DataDeNegocio): LinhaDigitavel | null {
  const texto = criacao.pedido.entrada.linhaDigitavel;
  if (texto === null) return null;
  const linha = LinhaDigitavel.ler(texto, hoje);
  for (const parcela of criacao.novo.parcelamento.parcelas) exigirLinhaCoerente(linha, parcela);
  return linha;
}

function contextoDasRegras(tx: Tx, criacao: Criacao): ContextoDasReferencias {
  const { ator, entrada } = criacao.pedido;
  const { linhas } = criacao.novo.rateio;
  return {
    tx,
    organizacaoId: ator.organizacaoId,
    pessoaId: entrada.pessoaId,
    conferirPessoaAtiva: true,
    categoriaIds: semRepetir(linhas.map((linha) => linha.categoriaId)),
    centroIds: semRepetir(linhas.map((linha) => linha.centroDeCustoId)),
    contaPrevistaId: entrada.contaPrevistaId,
  };
}

/**
 * Títulos a pagar e a receber da empresa ativa (`docs/03` S4.3, D52). Uma transação `comTenant`:
 * fuso → linha digitável (422) → referências travadas (422) → RN-07a (409) → RN-07b (422 sem
 * confirmação) → alçada (RN-09: com regra, o título nasce `aguardando_aprovacao`) → título, parcelas,
 * rateio e solicitação de aprovação → auditoria `aprovacao.abrir`, `titulo.criar` e
 * `titulo.confirmar_duplicidade` (sempre que confirmou) na mesma transação (RN-18). Sem outbox.
 */
export class TitulosService {
  constructor(private readonly deps: DependenciasTitulos) {}

  async criar(pedido: PedidoDeCriacao): Promise<TituloDto> {
    const justificativa = justificativaDaConfirmacao(pedido.ator, pedido.entrada);
    const criacao: Criacao = { pedido, novo: montarTituloNovo(pedido.entrada), justificativa };
    return traduzindoConflitosDoTitulo(async () =>
      this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) => this.criarNa(tx, criacao)),
    );
  }

  private async criarNa(tx: Tx, criacao: Criacao): Promise<TituloDto> {
    const { ator } = criacao.pedido;
    const hoje = DataDeNegocio.hoje(this.deps.agora(), await this.deps.fuso.ler(tx, ator.organizacaoId));
    const linha = lerLinha(criacao, hoje);
    await this.deps.regras.verificar(contextoDasRegras(tx, criacao));
    if (linha !== null) await this.deps.duplicidade.conferirLinha(tx, ator.organizacaoId, linha.digitos);
    const possiveis = await this.possiveisDuplicidades(tx, criacao);
    const alcada = await this.regraDaAlcada(tx, criacao);
    const id = await this.gravar(tx, criacao, { linha, alcada });
    const dados = await this.reler(tx, ator, id);
    await this.auditar(tx, criacao, {
      acao: 'titulo.criar',
      id,
      depois: retratoDaCriacao(dados, {
        confirmouDuplicidade: criacao.justificativa !== null,
        alcada: alcada.situacao,
      }),
    });
    if (criacao.justificativa !== null && possiveis !== null) {
      const depois = retratoDaConfirmacao(criacao.justificativa, possiveis);
      await this.auditar(tx, criacao, { acao: 'titulo.confirmar_duplicidade', id, depois });
    }
    return this.deps.mapper.paraDto(dados, ator, hoje);
  }

  /**
   * RN-07b: existentes sem confirmação → 422 `possivel_duplicidade` (nada gravado). Devolve as
   * existentes (talvez nenhuma) quando confirmou, para a auditoria; `null` sem confirmação.
   */
  private async possiveisDuplicidades(tx: Tx, criacao: Criacao): Promise<PossiveisDuplicidades | null> {
    const { ator, entrada } = criacao.pedido;
    const possiveis = await this.deps.duplicidade.possiveis(tx, {
      organizacaoId: ator.organizacaoId,
      tipo: entrada.tipo,
      pessoaId: entrada.pessoaId,
      pares: criacao.novo.parcelamento.parcelas,
      excetoTituloId: null,
    });
    return existentesConfirmadas(possiveis, criacao.justificativa, { ator, mapper: this.deps.mapper });
  }

  /** RN-09: compara a soma das parcelas, sem encargos; título novo segue o módulo contratado agora. */
  private async regraDaAlcada(tx: Tx, criacao: Criacao): Promise<ResultadoDaAlcada> {
    const { ator, entrada } = criacao.pedido;
    const { parcelamento, rateio } = criacao.novo;
    return this.deps.alcada.regraPara(tx, {
      organizacaoId: ator.organizacaoId,
      titulo: { tipo: entrada.tipo, valorTotal: parcelamento.total, rateio: rateio.linhas },
      emAprovacao: false,
    });
  }

  /** Título → parcelas → rateio → solicitação: fora desta ordem o banco recusa (`docs/02` §5.10). */
  private async gravar(tx: Tx, criacao: Criacao, { linha, alcada }: Conferida): Promise<string> {
    const { ator, entrada } = criacao.pedido;
    const { parcelamento, rateio, encargos } = criacao.novo;
    const { organizacaoId } = ator;
    const { regra } = alcada;
    const tituloId = novoUuidV7();
    const status: StatusDoTitulo = regra === null ? 'aberto' : 'aguardando_aprovacao';
    await this.deps.titulos.inserir(tx, {
      id: tituloId,
      organizacaoId,
      tipo: entrada.tipo,
      status,
      pessoaId: entrada.pessoaId,
      descricao: entrada.descricao,
      documentoNumero: entrada.documentoNumero,
      linhaDigitavel: linha?.digitos ?? null,
      competencia: entrada.competencia,
      valorTotal: parcelamento.total,
      criadoPor: ator.noBanco().usuarioId,
    });
    const { contaPrevistaId } = entrada;
    const { parcelas } = parcelamento;
    const lote = { organizacaoId, tituloId, parcelas, contaPrevistaId, encargos };
    await this.deps.parcelas.inserirLote(tx, lote);
    await this.deps.rateios.inserirLote(tx, { organizacaoId, tituloId, rateio });
    if (regra !== null) await this.abrirAprovacao(tx, criacao, { tituloId, regra });
    return tituloId;
  }

  private async abrirAprovacao(
    tx: Tx,
    criacao: Criacao,
    alvo: { readonly tituloId: string; readonly regra: RegraGravada },
  ): Promise<void> {
    const { ator, origem } = criacao.pedido;
    await this.deps.solicitacoes.abrir(tx, { ...alvo, motivo: 'criacao', ator, requisicao: origem });
    await this.deps.solicitacoes.conferirCoerencia(tx);
  }

  private async reler(tx: Tx, ator: Ator, id: string): Promise<DadosDoTitulo> {
    const dados = await this.deps.titulos.obterCompleto(tx, { organizacaoId: ator.organizacaoId, id });
    if (dados === null) throw new Error('Título recém-gravado não encontrado na mesma transação.');
    return dados;
  }

  private async auditar(
    tx: Tx,
    criacao: Criacao,
    registro: { readonly acao: string; readonly id: string; readonly depois: Retrato },
  ): Promise<void> {
    const { ator, origem } = criacao.pedido;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: registro.acao,
      entidadeTipo: ENTIDADE,
      entidadeId: registro.id,
      depois: registro.depois,
      origem,
    });
  }
}
