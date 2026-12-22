import type { MotorDeAprovacao } from '../../../domain/aprovacoes/motor-de-aprovacao.js';
import { maquinaDaSolicitacaoDeAprovacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { maquinaDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import { ErroConflito, ErroPermissao, ErroTransicao } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { PessoaDaEmpresa } from '../../equipe/services/vinculos-da-empresa.service.js';
import type {
  SolicitacaoDeAprovacaoDto,
  SolicitacaoDeAprovacaoMapper,
} from '../mappers/solicitacao-de-aprovacao.mapper.js';
import type { DecisoesRepository } from '../repositories/decisoes.repository.js';
import type {
  IdsNaEmpresa,
  SolicitacaoLida,
  SolicitacoesRepository,
} from '../repositories/solicitacoes.repository.js';
import type {
  TituloEmAprovacao,
  TituloEmAprovacaoRepository,
} from '../repositories/titulo-em-aprovacao.repository.js';
import type { DecisaoPretendida, PassoDaDecisao } from './decisao-pretendida.js';
import { alcadaDe, emDecisao, PERMISSAO_DE_APROVAR, type Situacao } from './situacao-da-solicitacao.js';

export interface DependenciasDoProcesso {
  readonly solicitacoes: SolicitacoesRepository;
  readonly decisoes: DecisoesRepository;
  readonly titulos: TituloEmAprovacaoRepository;
  readonly motor: MotorDeAprovacao;
  readonly executor: ExecutorDeTransicao;
  readonly mapper: SolicitacaoDeAprovacaoMapper;
  readonly agora: () => Date;
}

/** Quem decide e de onde (para a auditoria). */
export interface Autoria {
  readonly ator: Ator;
  readonly origem: OrigemRequisicao;
}

/** Tudo lido depois das travas. */
export interface SituacaoTravada extends Situacao {
  readonly titulo: TituloEmAprovacao;
}

/** A decisão já aceita: só falta gravar. */
export interface DecisaoAceita {
  readonly situacao: SituacaoTravada;
  readonly aprovador: PessoaDaEmpresa;
  readonly passo: PassoDaDecisao;
}

function exigirEmAberto({ versao, status }: SolicitacaoLida, pretendida: DecisaoPretendida): void {
  if (versao !== pretendida.versao) throw new ErroConflito('estado_alterado', { versao });
  if (status === 'pendente') return;
  throw new ErroTransicao(maquinaDaSolicitacaoDeAprovacao.nome, pretendida.decisao, status);
}

/** A permissão de agora: a da requisição pode ter caído enquanto a transação esperava a trava. */
export function exigirQuePossa(pessoa: PessoaDaEmpresa | null): PessoaDaEmpresa {
  if (pessoa?.pode === true) return pessoa;
  throw new ErroPermissao('sem_permissao', { permissao: PERMISSAO_DE_APROVAR });
}

function exigida<T>(valor: T | undefined): T {
  if (valor === undefined) throw new Error('Solicitação travada não encontrada na mesma transação.');
  return valor;
}

/**
 * Os passos de uma decisão, na transação de quem chama: `DecisoesService` (uma) e `DecisoesEmLoteService`
 * (várias). Ordem: `travar` → `ler` → a trava do vínculo, de quem chama → `avaliar` → `gravar` →
 * `conferirCoerencia`, uma vez e depois da última gravação → `responder`.
 */
export class ProcessoDaDecisao {
  constructor(private readonly deps: DependenciasDoProcesso) {}

  /** Todos os títulos → todas as solicitações, por id: a ordem da edição e do cancelamento. */
  async travar(tx: Tx, solicitacoes: IdsNaEmpresa): Promise<void> {
    const { organizacaoId } = solicitacoes;
    const tituloIds = await this.deps.solicitacoes.titulosDonos(tx, solicitacoes);
    if (tituloIds.length === 0) return;
    await this.deps.titulos.travar(tx, { organizacaoId, ids: tituloIds });
    await this.deps.solicitacoes.travar(tx, solicitacoes);
  }

  /** Por id da solicitação; a que não é desta empresa não vem. */
  async ler(tx: Tx, solicitacoes: IdsNaEmpresa): Promise<ReadonlyMap<string, SituacaoTravada>> {
    const lidas = await this.deps.solicitacoes.ler(tx, solicitacoes);
    if (lidas.length === 0) return new Map();
    const titulos = await this.deps.titulos.ler(tx, this.titulosDas(solicitacoes, lidas));
    const porId = new Map(titulos.map((titulo) => [titulo.id, titulo] as const));
    const decisoes = await this.deps.decisoes.listar(tx, solicitacoes);
    return new Map(
      lidas.map((solicitacao) => {
        const { id, tituloId } = solicitacao;
        const dela = decisoes.filter((decisao) => decisao.solicitacaoId === id);
        return [id, { solicitacao, titulo: exigida(porId.get(tituloId)), decisoes: dela }] as const;
      }),
    );
  }

  /** Só confere, sem gravar: o passo a dar ou a recusa. */
  avaliar(
    situacao: SituacaoTravada,
    pessoa: PessoaDaEmpresa | null,
    pretendida: DecisaoPretendida,
  ): DecisaoAceita {
    exigirEmAberto(situacao.solicitacao, pretendida);
    const aprovador = exigirQuePossa(pessoa);
    const passo = pretendida.planejar(this.deps.motor, emDecisao(situacao), aprovador);
    return { situacao, aprovador, passo };
  }

  /**
   * Decisão → solicitação → título, em comandos seguidos: o banco recusa qualquer escrita sensível
   * entre aprovar a solicitação e abrir o título.
   */
  async gravar(tx: Tx, autoria: Autoria, aceita: DecisaoAceita): Promise<void> {
    const { situacao, aprovador, passo } = aceita;
    await this.deps.decisoes.inserir(tx, {
      id: novoUuidV7(),
      solicitacao: { organizacaoId: autoria.ator.organizacaoId, id: situacao.solicitacao.id },
      nivel: passo.nivelDecidido,
      usuarioId: aprovador.usuarioId,
      decisao: passo.decisao,
      justificativa: passo.justificativa,
    });
    await this.moverSolicitacao(tx, autoria, aceita);
    if (passo.encerra) await this.moverTitulo(tx, autoria, aceita);
  }

  /** Só depois da última gravação: daqui ao fim a conferência é por comando e recusaria a seguinte. */
  async conferirCoerencia(tx: Tx): Promise<void> {
    await this.deps.solicitacoes.conferirCoerencia(tx);
  }

  /** As solicitações relidas, na ordem dos ids. */
  async responder(
    tx: Tx,
    solicitacoes: IdsNaEmpresa,
    leitor: PessoaDaEmpresa,
  ): Promise<SolicitacaoDeAprovacaoDto[]> {
    const situacoes = await this.ler(tx, solicitacoes);
    const lidas = [...situacoes.values()].map((situacao) => situacao.solicitacao);
    const resumos = await this.deps.titulos.resumir(tx, this.titulosDas(solicitacoes, lidas));
    const porId = new Map(resumos.map((resumo) => [resumo.id, resumo] as const));
    return solicitacoes.ids.map((id) => {
      const situacao = exigida(situacoes.get(id));
      const { solicitacao } = situacao;
      const titulo = exigida(porId.get(solicitacao.tituloId));
      const vista = { solicitacao, alcada: alcadaDe(solicitacao), emDecisao: emDecisao(situacao), titulo };
      return this.deps.mapper.paraDto(vista, leitor);
    });
  }

  /** Sem repetir: duas solicitações podem ser do mesmo título. */
  private titulosDas({ organizacaoId }: IdsNaEmpresa, lidas: readonly SolicitacaoLida[]): IdsNaEmpresa {
    return { organizacaoId, ids: [...new Set(lidas.map((lida) => lida.tituloId))] };
  }

  private async moverSolicitacao(
    tx: Tx,
    { ator, origem }: Autoria,
    { situacao, passo }: DecisaoAceita,
  ): Promise<void> {
    const { id, versao } = situacao.solicitacao;
    await this.deps.executor.executar(tx, {
      maquina: maquinaDaSolicitacaoDeAprovacao,
      alvo: { tabela: 'solicitacoes_aprovacao', id },
      versao,
      acao: passo.acao,
      contexto: null,
      ator,
      origem: 'painel',
      requisicao: origem,
      ...(passo.justificativa === null ? {} : { justificativa: passo.justificativa }),
      ...(passo.proximoNivel === null ? {} : { campos: { nivel_atual: passo.proximoNivel } }),
    });
  }

  /** `aprovado_em` é do relógio do servidor. Título em aprovação nunca tem baixa. */
  private async moverTitulo(
    tx: Tx,
    { ator, origem }: Autoria,
    { situacao, passo }: DecisaoAceita,
  ): Promise<void> {
    const { id, versao } = situacao.titulo;
    await this.deps.executor.executar(tx, {
      maquina: maquinaDoTitulo,
      alvo: { tabela: 'titulos', id },
      versao,
      acao: passo.decisao,
      contexto: { temBaixas: false },
      ator,
      origem: 'sistema',
      requisicao: origem,
      ...(passo.justificativa === null ? {} : { justificativa: passo.justificativa }),
      ...(passo.decisao === 'aprovar' ? { campos: { aprovado_em: this.deps.agora() } } : {}),
    });
  }
}
