import { Ator } from '../../../domain/permissoes/ator.js';
import { exigirLinhaCoerente } from '../../../domain/titulos/coerencia-da-linha.js';
import { LinhaDigitavel } from '../../../domain/titulos/linha-digitavel.js';
import type { StatusDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { montarTituloNovo, type TituloNovo } from '../../../domain/titulos/titulo-novo.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { type OrigemRequisicao, SEM_REQUISICAO } from '../../../shared/http/origem.js';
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
import { contextoDaCriacao, type ContextoDasReferencias } from '../regras/contexto-das-referencias.js';
import type { EntradaCriarTitulo } from '../validators/criar-titulo.validator.js';
import { existentesConfirmadas, justificativaDaConfirmacao } from './confirmacao-de-duplicidade.js';
import { traduzindoConflitosDoTitulo } from './conflitos-do-titulo.js';
import type { DuplicidadeDeTituloService } from './duplicidade-de-titulo.service.js';
import {
  type Confirmacao,
  type RecorrenciaDeOrigem,
  retratoDaConfirmacao,
  retratoDaCriacao,
  type Retrato,
} from './retratos-do-titulo.js';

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

/** O que se lança, sem a confirmação de duplicidade. */
type DadosLancados = Omit<EntradaCriarTitulo, 'confirmarDuplicidade' | 'justificativa'>;

/** O título de uma data da recorrência (S8.4, D120 c): quem age é o sistema, em nome de quem a criou. */
export interface PedidoDaRecorrencia {
  readonly organizacaoId: string;
  readonly recorrencia: RecorrenciaDeOrigem;
  readonly titulo: Omit<DadosLancados, 'documentoNumero' | 'linhaDigitavel'>;
  readonly criadoPor: string;
  readonly editoresSensiveis: readonly string[];
  readonly confirmacao: Confirmacao | null;
}

/** O pedido já conferido fora da transação, igual para a pessoa e para a recorrência. */
interface Criacao {
  readonly ator: Ator;
  readonly origem: OrigemRequisicao;
  readonly entrada: DadosLancados;
  readonly novo: TituloNovo;
  readonly criadoPor: string;
  readonly editoresSensiveis: readonly string[];
  readonly confirmacao: Confirmacao | null;
  readonly recorrencia: RecorrenciaDeOrigem | null;
}

/** O que sai das conferências para a gravação. */
interface Conferida {
  readonly linha: LinhaDigitavel | null;
  /** As parecidas que a pessoa confirmou (talvez nenhuma); nulas sem confirmação. */
  readonly possiveis: PossiveisDuplicidades | null;
  /** Com regra (RN-09), travada, o título nasce aguardando aprovação; sem, nasce aberto. */
  readonly alcada: ResultadoDaAlcada;
}

const ENTIDADE = 'titulo';

/** D52 (d): a linha é lida no "hoje" da empresa e confere com a parcela única (o validator garante uma). */
function lerLinha({ entrada, novo }: Criacao, hoje: DataDeNegocio): LinhaDigitavel | null {
  const texto = entrada.linhaDigitavel;
  if (texto === null) return null;
  const linha = LinhaDigitavel.ler(texto, hoje);
  for (const parcela of novo.parcelamento.parcelas) exigirLinhaCoerente(linha, parcela);
  return linha;
}

function contextoDasRegras(tx: Tx, { ator, entrada, novo }: Criacao): ContextoDasReferencias {
  const { pessoaId, contaPrevistaId } = entrada;
  const { organizacaoId } = ator;
  return contextoDaCriacao(tx, { organizacaoId, pessoaId, rateio: novo.rateio.linhas, contaPrevistaId });
}

function criacaoDaPessoa({ ator, entrada, origem }: PedidoDeCriacao): Criacao {
  const justificativa = justificativaDaConfirmacao(ator, entrada);
  return {
    ator,
    origem,
    entrada,
    novo: montarTituloNovo(entrada),
    criadoPor: ator.noBanco().usuarioId,
    editoresSensiveis: [],
    confirmacao: justificativa === null ? null : { justificativa },
    recorrencia: null,
  };
}

function criacaoDaRecorrencia({ organizacaoId, titulo, ...pedido }: PedidoDaRecorrencia): Criacao {
  return {
    ...pedido,
    ator: Ator.sistema(organizacaoId),
    origem: SEM_REQUISICAO,
    entrada: { ...titulo, documentoNumero: null, linhaDigitavel: null },
    novo: montarTituloNovo(titulo),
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
    const criacao = criacaoDaPessoa(pedido);
    const { ator } = pedido;
    return traduzindoConflitosDoTitulo(async () =>
      this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
        const hoje = await this.hoje(tx, ator);
        return this.deps.mapper.paraDto(await this.criarNa(tx, criacao, hoje), ator, hoje);
      }),
    );
  }

  /**
   * O título da recorrência (S8.4), na transação `comSistema` de quem chama, que já travou a recorrência; com as
   * mesmas conferências do manual (RN-11). Devolve o id. Toda recusa (`ErroRegra`) sai antes da primeira
   * gravação: quem chama pode capturá-la e seguir na mesma transação. Exige a montagem do worker
   * (`montarTitulosDoWorker`): a da API lê os módulos pela empresa da sessão, que aqui não há.
   */
  async criarDaRecorrencia(tx: Tx, pedido: PedidoDaRecorrencia): Promise<string> {
    const criacao = criacaoDaRecorrencia(pedido);
    const { id } = await this.criarNa(tx, criacao, await this.hoje(tx, criacao.ator));
    return id;
  }

  private async hoje(tx: Tx, { organizacaoId }: Ator): Promise<DataDeNegocio> {
    return DataDeNegocio.hoje(this.deps.agora(), await this.deps.fuso.ler(tx, organizacaoId));
  }

  private async criarNa(tx: Tx, criacao: Criacao, hoje: DataDeNegocio): Promise<DadosDoTitulo> {
    const conferida = await this.conferir(tx, criacao, hoje);
    const id = await this.gravar(tx, criacao, conferida);
    const dados = await this.reler(tx, criacao.ator, id);
    await this.auditarCriacao(tx, criacao, { dados, ...conferida });
    return dados;
  }

  /** Nada é gravado aqui. */
  private async conferir(tx: Tx, criacao: Criacao, hoje: DataDeNegocio): Promise<Conferida> {
    const { organizacaoId } = criacao.ator;
    const linha = lerLinha(criacao, hoje);
    await this.deps.regras.verificar(contextoDasRegras(tx, criacao));
    if (linha !== null) await this.deps.duplicidade.conferirLinha(tx, organizacaoId, linha.digitos);
    const possiveis = await this.possiveisDuplicidades(tx, criacao);
    return { linha, possiveis, alcada: await this.regraDaAlcada(tx, criacao) };
  }

  /**
   * RN-07b: existentes sem confirmação → 422 `possivel_duplicidade` (nada gravado). Devolve as
   * existentes (talvez nenhuma) quando confirmou, para a auditoria; `null` sem confirmação.
   */
  private async possiveisDuplicidades(tx: Tx, criacao: Criacao): Promise<PossiveisDuplicidades | null> {
    const { ator, entrada, novo, confirmacao } = criacao;
    const possiveis = await this.deps.duplicidade.possiveis(tx, {
      organizacaoId: ator.organizacaoId,
      tipo: entrada.tipo,
      pessoaId: entrada.pessoaId,
      pares: novo.parcelamento.parcelas,
      excetoTituloId: null,
    });
    const quem = { ator, mapper: this.deps.mapper };
    return existentesConfirmadas(possiveis, confirmacao?.justificativa ?? null, quem);
  }

  /** RN-09: compara a soma das parcelas, sem encargos; título novo segue o módulo contratado agora. */
  private async regraDaAlcada(tx: Tx, { ator, entrada, novo }: Criacao): Promise<ResultadoDaAlcada> {
    const { parcelamento, rateio } = novo;
    return this.deps.alcada.regraPara(tx, {
      organizacaoId: ator.organizacaoId,
      titulo: { tipo: entrada.tipo, valorTotal: parcelamento.total, rateio: rateio.linhas },
      emAprovacao: false,
    });
  }

  /** Título → parcelas → rateio → solicitação: fora desta ordem o banco recusa (`docs/02` §5.10). */
  private async gravar(tx: Tx, criacao: Criacao, { linha, alcada }: Conferida): Promise<string> {
    const { entrada, criadoPor, editoresSensiveis } = criacao;
    const { parcelamento, rateio, encargos } = criacao.novo;
    const { organizacaoId } = criacao.ator;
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
      criadoPor,
      editoresSensiveis,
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
    { ator, origem }: Criacao,
    alvo: { readonly tituloId: string; readonly regra: RegraGravada },
  ): Promise<void> {
    await this.deps.solicitacoes.abrir(tx, { ...alvo, motivo: 'criacao', ator, requisicao: origem });
    await this.deps.solicitacoes.conferirCoerencia(tx);
  }

  private async reler(tx: Tx, ator: Ator, id: string): Promise<DadosDoTitulo> {
    const dados = await this.deps.titulos.obterCompleto(tx, { organizacaoId: ator.organizacaoId, id });
    if (dados === null) throw new Error('Título recém-gravado não encontrado na mesma transação.');
    return dados;
  }

  private async auditarCriacao(
    tx: Tx,
    criacao: Criacao,
    { dados, alcada, possiveis }: Conferida & { readonly dados: DadosDoTitulo },
  ): Promise<void> {
    const { confirmacao, recorrencia } = criacao;
    const { id } = dados;
    const confirmouDuplicidade = confirmacao !== null;
    const retrato = retratoDaCriacao(dados, { confirmouDuplicidade, alcada: alcada.situacao, recorrencia });
    await this.auditar(tx, criacao, { acao: 'titulo.criar', id, depois: retrato });
    if (confirmacao === null || possiveis === null) return;
    const depois = retratoDaConfirmacao(confirmacao, possiveis);
    await this.auditar(tx, criacao, { acao: 'titulo.confirmar_duplicidade', id, depois });
  }

  private async auditar(
    tx: Tx,
    { ator, origem }: Criacao,
    registro: { readonly acao: string; readonly id: string; readonly depois: Retrato },
  ): Promise<void> {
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
