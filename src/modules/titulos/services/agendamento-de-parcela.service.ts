import type { Ator } from '../../../domain/permissoes/ator.js';
import { parcelaAceitaAgendamento } from '../../../domain/titulos/acoes-da-parcela.js';
import {
  planejarAgendamento,
  type AgendamentoDaParcela,
  type PlanoDeAgendamento,
} from '../../../domain/titulos/agendamento-da-parcela.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Auditor, DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Logger } from '../../../infra/logger.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { Regra } from '../../../shared/validators/regra.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import type { ParcelaDaAgendaDto, ParcelaMapper } from '../mappers/parcela.mapper.js';
import type {
  AgendaDeParcelasRepository,
  DadosDaParcelaNaAgenda,
} from '../repositories/agenda-de-parcelas.repository.js';
import type {
  ChaveDaParcela,
  ParcelaAgendavel,
  ParcelasRepository,
} from '../repositories/parcelas.repository.js';
import type { TitulosRepository, TituloTravado } from '../repositories/titulos.repository.js';
import type { ContextoDaConta } from '../regras/contexto-das-referencias.js';
import type { EntradaAgendarParcela } from '../validators/agendar-parcela.validator.js';
import { gravandoSemCorrida } from './conflitos-do-titulo.js';

export interface DependenciasDoAgendamento {
  readonly banco: Banco;
  readonly titulos: TitulosRepository;
  readonly parcelas: ParcelasRepository;
  readonly agenda: AgendaDeParcelasRepository;
  /** D55 (d): conta da empresa e ativa, travada `FOR SHARE` (depois do título e da parcela). */
  readonly conta: Regra<ContextoDaConta>;
  readonly fuso: FusoDaEmpresaRepository;
  readonly mapper: ParcelaMapper;
  readonly auditor: Auditor;
  readonly logger: Pick<Logger, 'warn'>;
  readonly agora: () => Date;
}

export interface PedidoDeAgendamentoDaParcela {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: EntradaAgendarParcela;
  readonly origem: OrigemRequisicao;
}

/** O agendamento dentro da transação, com título e parcela travados. */
interface EmCurso {
  readonly tx: Tx;
  readonly pedido: PedidoDeAgendamentoDaParcela;
  readonly chave: ChaveDaParcela;
  readonly titulo: TituloTravado;
  readonly parcela: ParcelaAgendavel;
}

const ENTIDADE = 'parcela';
const ACAO = 'parcela.agendar';

const estadoAlterado = (): ErroConflito => new ErroConflito('estado_alterado');

type Retrato = Record<string, DadoAuditado>;

/** D55 (k): só os campos que mudaram, mais a versão. */
function retratoDe(campos: AgendamentoDaParcela, plano: PlanoDeAgendamento, versao: number): Retrato {
  return {
    ...(plano.dataMudou ? { dataProgramada: campos.dataProgramada?.paraTexto() ?? null } : {}),
    ...(plano.contaMudou ? { contaPrevistaId: campos.contaPrevistaId } : {}),
    versao,
  };
}

/**
 * Agendar, reagendar ou desagendar uma parcela (`PATCH /parcelas/:id/agendamento`, S4.6, D55).
 * Uma transação `comTenant`: hoje da empresa → título travado pela parcela (404) → parcela travada
 * → 409 versão da parcela → 422 `parcela_nao_agendavel` → plano (422 data; sem mudança devolve sem
 * gravar) → conta nova (422) → parcela e versão do título → releitura pela agenda → auditoria
 * `parcela.agendar` (RN-18). Zero efeito em saldo, livro, totais e DRE (RN-01, RN-03).
 */
export class AgendamentoDeParcelaService {
  constructor(private readonly deps: DependenciasDoAgendamento) {}

  async agendar(pedido: PedidoDeAgendamentoDaParcela): Promise<ParcelaDaAgendaDto> {
    const { ator } = pedido;
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const hoje = DataDeNegocio.hoje(this.deps.agora(), await this.deps.fuso.ler(tx, ator.organizacaoId));
      const emCurso = await this.travar(tx, pedido);
      const plano = planejarAgendamento(emCurso.parcela, pedido.entrada, hoje);
      if (plano !== null) await this.aplicar(emCurso, plano);
      return this.deps.mapper.paraDto(await this.reler(emCurso), hoje, ator);
    });
  }

  /** D55 (g): título (FOR NO KEY UPDATE) → parcela (FOR UPDATE) → versão → status. */
  private async travar(tx: Tx, pedido: PedidoDeAgendamentoDaParcela): Promise<EmCurso> {
    const chave = { organizacaoId: pedido.ator.organizacaoId, id: pedido.id };
    const titulo = await this.deps.titulos.travarDaParcela(tx, chave);
    const parcela = titulo === null ? null : await this.deps.parcelas.travarUma(tx, chave);
    if (titulo === null || parcela === null) throw new ErroNaoEncontrado('Parcela');
    if (parcela.versao !== pedido.entrada.versao) {
      throw new ErroConflito('estado_alterado', { versao: parcela.versao });
    }
    const situacao = { statusDaParcela: parcela.status, statusDoTitulo: titulo.status };
    if (!parcelaAceitaAgendamento(situacao)) throw new ErroRegra('parcela_nao_agendavel', situacao);
    return { tx, pedido, chave, titulo, parcela };
  }

  /** Conta nova (D55 d) → parcela e versão do título (D55 g) → auditoria (D55 k). */
  private async aplicar(emCurso: EmCurso, plano: PlanoDeAgendamento): Promise<void> {
    const { tx, chave, titulo, parcela } = emCurso;
    if (plano.contaMudou) {
      const { contaPrevistaId } = plano;
      await this.deps.conta.verificar({ tx, organizacaoId: chave.organizacaoId, contaPrevistaId });
    }
    await gravandoSemCorrida({ logger: this.deps.logger, tituloId: titulo.id }, async () => {
      const agendamento = { chave, versaoLida: parcela.versao, ...plano };
      if (!(await this.deps.parcelas.agendar(tx, agendamento))) throw estadoAlterado();
      const doTitulo = { organizacaoId: chave.organizacaoId, id: titulo.id };
      if (!(await this.deps.titulos.subirVersao(tx, doTitulo, titulo.versao))) throw estadoAlterado();
    });
    await this.auditar(emCurso, plano);
  }

  private async auditar(emCurso: EmCurso, plano: PlanoDeAgendamento): Promise<void> {
    const { tx, pedido, parcela, titulo } = emCurso;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: pedido.ator.organizacaoId,
      usuarioId: pedido.ator.usuarioId,
      acao: ACAO,
      entidadeTipo: ENTIDADE,
      entidadeId: parcela.id,
      antes: retratoDe(parcela, plano, parcela.versao),
      depois: { ...retratoDe(plano, plano, parcela.versao + 1), tituloId: titulo.id },
      origem: pedido.origem,
    });
  }

  private async reler(emCurso: EmCurso): Promise<DadosDaParcelaNaAgenda> {
    const { tx, chave } = emCurso;
    const dados = await this.deps.agenda.obter(tx, chave.organizacaoId, chave.id);
    if (dados === null) throw new Error('Parcela travada não encontrada na mesma transação.');
    return dados;
  }
}
