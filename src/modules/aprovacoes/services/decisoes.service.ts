import { montarNiveis } from '../../../domain/aprovacoes/montar-niveis.js';
import type { MotorDeAprovacao } from '../../../domain/aprovacoes/motor-de-aprovacao.js';
import { maquinaDaSolicitacaoDeAprovacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type {
  DecisaoRegistrada,
  SolicitacaoEmDecisao,
} from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { maquinaDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import {
  ErroConflito,
  ErroNaoEncontrado,
  ErroPermissao,
  ErroTransicao,
} from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type {
  PessoaDaEmpresa,
  VinculosDaEmpresaService,
} from '../../equipe/services/vinculos-da-empresa.service.js';
import type {
  SolicitacaoDeAprovacaoDto,
  SolicitacaoDeAprovacaoMapper,
} from '../mappers/solicitacao-de-aprovacao.mapper.js';
import type { DecisoesRepository } from '../repositories/decisoes.repository.js';
import type {
  AlcadaDaSolicitacao,
  ChaveDaSolicitacao,
  SolicitacaoLida,
  SolicitacoesRepository,
} from '../repositories/solicitacoes.repository.js';
import type {
  TituloEmAprovacao,
  TituloEmAprovacaoRepository,
} from '../repositories/titulo-em-aprovacao.repository.js';
import type { EntradaAprovarSolicitacao } from '../validators/aprovar-solicitacao.validator.js';
import type { EntradaRejeitarSolicitacao } from '../validators/rejeitar-solicitacao.validator.js';
import {
  aprovacaoPretendida,
  rejeicaoPretendida,
  type DecisaoPretendida,
  type PassoDaDecisao,
} from './decisao-pretendida.js';

const PERMISSAO_DE_APROVAR = 'titulos.aprovar';

export interface DependenciasDasDecisoes {
  readonly banco: Banco;
  readonly solicitacoes: SolicitacoesRepository;
  readonly decisoes: DecisoesRepository;
  readonly titulos: TituloEmAprovacaoRepository;
  readonly vinculos: VinculosDaEmpresaService;
  readonly motor: MotorDeAprovacao;
  readonly executor: ExecutorDeTransicao;
  readonly mapper: SolicitacaoDeAprovacaoMapper;
  readonly agora: () => Date;
}

/** Quem decide, qual solicitação e de onde (para a auditoria). */
export interface PedidoDeDecisao<E> {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: E;
  readonly origem: OrigemRequisicao;
}

/** Tudo lido depois das travas. */
interface Situacao {
  readonly solicitacao: SolicitacaoLida;
  readonly titulo: TituloEmAprovacao;
  readonly decisoes: readonly DecisaoRegistrada[];
}

/** A decisão já aceita: só falta gravar. */
interface DecisaoAceita {
  readonly situacao: Situacao;
  readonly aprovador: PessoaDaEmpresa;
  readonly passo: PassoDaDecisao;
}

/** A pendente sempre tem retrato e nível (CHECK do banco): sem eles é defeito nosso. */
function alcadaDe({ alcada }: SolicitacaoLida): AlcadaDaSolicitacao {
  if (alcada === null) throw new Error('Solicitação de aprovação sem o retrato da regra.');
  return alcada;
}

function emDecisao({ solicitacao, titulo, decisoes }: Situacao): SolicitacaoEmDecisao {
  const { niveis, nivelAtual } = alcadaDe(solicitacao);
  return {
    status: solicitacao.status,
    nivelAtual,
    niveis: montarNiveis(niveis),
    decisoes,
    criadorId: titulo.criadorId,
    editoresSensiveisIds: titulo.editoresSensiveisIds,
  };
}

function exigirEmAberto({ versao, status }: SolicitacaoLida, pretendida: DecisaoPretendida): void {
  if (versao !== pretendida.versao) throw new ErroConflito('estado_alterado', { versao });
  if (status === 'pendente') return;
  throw new ErroTransicao(maquinaDaSolicitacaoDeAprovacao.nome, pretendida.decisao, status);
}

/** A permissão de agora: a da requisição pode ter caído enquanto a transação esperava a trava. */
function exigirQuePossa(pessoa: PessoaDaEmpresa | null): PessoaDaEmpresa {
  if (pessoa?.pode === true) return pessoa;
  throw new ErroPermissao('sem_permissao', { permissao: PERMISSAO_DE_APROVAR });
}

/**
 * Aprovar e rejeitar (S5.5b; RN-08, RN-09, RN-12, D61 d, D64 n). Uma transação `comTenant`. Travas:
 * título → solicitação → o próprio vínculo; o que decide é lido só depois da trava, em outro comando.
 * Recusas, nesta ordem: 404 → 409 `estado_alterado` → 409 `transicao_invalida` → 403 `sem_permissao`
 * → 403 da segregação (motor) → 422 `justificativa_obrigatoria`. A auditoria é a do executor (RN-18).
 */
export class DecisoesService {
  constructor(private readonly deps: DependenciasDasDecisoes) {}

  async aprovar(pedido: PedidoDeDecisao<EntradaAprovarSolicitacao>): Promise<SolicitacaoDeAprovacaoDto> {
    return this.decidir(pedido, aprovacaoPretendida(pedido.entrada.versao));
  }

  /** Uma rejeição encerra a solicitação, em qualquer nível (RN-12). */
  async rejeitar(pedido: PedidoDeDecisao<EntradaRejeitarSolicitacao>): Promise<SolicitacaoDeAprovacaoDto> {
    const { versao, justificativa } = pedido.entrada;
    return this.decidir(pedido, rejeicaoPretendida(versao, justificativa));
  }

  private async decidir(
    pedido: PedidoDeDecisao<unknown>,
    pretendida: DecisaoPretendida,
  ): Promise<SolicitacaoDeAprovacaoDto> {
    const { ator, id } = pedido;
    const chave = { organizacaoId: ator.organizacaoId, id };
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      await this.travar(tx, chave);
      const situacao = await this.ler(tx, chave);
      const pessoa = await this.deps.vinculos.travarProprio(tx, ator, PERMISSAO_DE_APROVAR);
      const aceita = this.avaliar(situacao, pessoa, pretendida);
      await this.gravar(tx, pedido, aceita);
      await this.deps.solicitacoes.conferirCoerencia(tx);
      return this.responder(tx, chave, aceita.aprovador);
    });
  }

  /** Título → solicitação: a mesma ordem da edição e do cancelamento. */
  private async travar(tx: Tx, chave: ChaveDaSolicitacao): Promise<void> {
    const tituloId = await this.deps.solicitacoes.tituloDe(tx, chave);
    if (tituloId === null) throw new ErroNaoEncontrado('Solicitação de aprovação');
    await this.deps.titulos.travar(tx, { organizacaoId: chave.organizacaoId, tituloId });
    await this.deps.solicitacoes.travar(tx, chave);
  }

  private async ler(tx: Tx, chave: ChaveDaSolicitacao): Promise<Situacao> {
    const solicitacao = await this.deps.solicitacoes.obter(tx, chave);
    if (solicitacao === null) throw new Error('Solicitação travada não encontrada na mesma transação.');
    const { tituloId } = solicitacao;
    const titulo = await this.deps.titulos.obter(tx, { organizacaoId: chave.organizacaoId, tituloId });
    return { solicitacao, titulo, decisoes: await this.deps.decisoes.listar(tx, chave) };
  }

  /** Só confere, sem gravar: o passo a dar ou a recusa. */
  private avaliar(
    situacao: Situacao,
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
   * entre aprovar a solicitação e abrir o título. Quem chama confere a coerência no fim.
   */
  private async gravar(tx: Tx, pedido: PedidoDeDecisao<unknown>, aceita: DecisaoAceita): Promise<void> {
    const { situacao, aprovador, passo } = aceita;
    await this.deps.decisoes.inserir(tx, {
      id: novoUuidV7(),
      solicitacao: { organizacaoId: pedido.ator.organizacaoId, id: situacao.solicitacao.id },
      nivel: passo.nivelDecidido,
      usuarioId: aprovador.usuarioId,
      decisao: passo.decisao,
      justificativa: passo.justificativa,
    });
    await this.moverSolicitacao(tx, pedido, aceita);
    if (passo.encerra) await this.moverTitulo(tx, pedido, aceita);
  }

  private async moverSolicitacao(
    tx: Tx,
    { ator, origem }: PedidoDeDecisao<unknown>,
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
    { ator, origem }: PedidoDeDecisao<unknown>,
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

  private async responder(
    tx: Tx,
    chave: ChaveDaSolicitacao,
    leitor: PessoaDaEmpresa,
  ): Promise<SolicitacaoDeAprovacaoDto> {
    const situacao = await this.ler(tx, chave);
    const { solicitacao } = situacao;
    const { organizacaoId } = chave;
    const titulo = await this.deps.titulos.resumir(tx, { organizacaoId, tituloId: solicitacao.tituloId });
    const vista = { solicitacao, alcada: alcadaDe(solicitacao), emDecisao: emDecisao(situacao), titulo };
    return this.deps.mapper.paraDto(vista, leitor);
  }
}
