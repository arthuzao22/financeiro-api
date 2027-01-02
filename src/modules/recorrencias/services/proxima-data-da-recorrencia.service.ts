import type { Ator } from '../../../domain/permissoes/ator.js';
import {
  exigirConfirmavel,
  proximaDataAoPular,
} from '../../../domain/recorrencias/decisao-da-proxima-data.js';
import { maquinaDaRecorrencia } from '../../../domain/recorrencias/recorrencia.maquina.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import { exigirJustificativa } from '../../../shared/validators/justificativa.js';
import type { RecorrenciaDto, RecorrenciaMapper } from '../mappers/recorrencia.mapper.js';
import type { RecorrenciasRepository } from '../repositories/recorrencias.repository.js';
import type { EntradaDecidirData } from '../validators/decidir-data.validator.js';
import { exigirGravada } from './conflitos-da-recorrencia.js';
import type { EscritaEmRecorrenciaService } from './escrita-em-recorrencia.service.js';
import type { RecorrenciaCompleta } from './leitura-de-recorrencias.js';
import type { PedidoDeGeracao } from './pedido-de-geracao.js';
import { retratoDaDecisao } from './retratos-da-recorrencia.js';
import { SEM_BLOQUEIO } from './sem-bloqueio.js';
import type { VisaoDeRecorrencias } from './visao-de-recorrencias.js';

export interface DependenciasDaProximaData {
  readonly banco: Banco;
  readonly recorrencias: RecorrenciasRepository;
  readonly escrita: EscritaEmRecorrenciaService;
  readonly executor: Pick<ExecutorDeTransicao, 'executar'>;
  readonly visao: VisaoDeRecorrencias;
  /** Gera na hora, em segundo plano, o que a escrita deixou no prazo (D117 i). */
  readonly geracao: Pick<PedidoDeGeracao, 'pedir'>;
  readonly mapper: RecorrenciaMapper;
}

export interface PedidoSobreAData {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: EntradaDecidirData;
  readonly origem: OrigemRequisicao;
}

/** Confere, e devolve a gravação a fazer com a justificativa aceita. */
type Decisao = (tx: Tx, antes: RecorrenciaCompleta) => (justificativa: string) => Promise<void>;

/**
 * O que a pessoa decide sobre a próxima data (S8.3c, D119 e, f), numa transação: trava e versão → estado (422) e
 * data (409) → justificativa (422) → gravação → auditoria. Não é campo sensível: quem decide não fica impedido
 * de aprovar. Quem gera é o worker, logo depois se a data já está no prazo.
 */
export class ProximaDataDaRecorrenciaService {
  constructor(private readonly deps: DependenciasDaProximaData) {}

  async pular(pedido: PedidoSobreAData): Promise<RecorrenciaDto> {
    return this.decidir(pedido, 'recorrencia.pular_data', (tx, antes) => {
      const proximaData = proximaDataAoPular(antes, pedido.entrada.data);
      return async () => this.avancar(tx, pedido, proximaData);
    });
  }

  async confirmarDuplicidade(pedido: PedidoSobreAData): Promise<RecorrenciaDto> {
    return this.decidir(pedido, 'recorrencia.confirmar_duplicidade', (tx, antes) => {
      exigirConfirmavel(antes, pedido.entrada.data);
      return async (justificativa) => {
        const { usuarioId, organizacaoId } = pedido.ator.noBanco();
        const gravou = await this.deps.recorrencias.confirmarDuplicidade(tx, {
          chave: { organizacaoId, id: antes.id },
          versaoLida: antes.versao,
          confirmadaPor: usuarioId,
          justificativa,
        });
        exigirGravada(gravou);
      };
    });
  }

  private async decidir(pedido: PedidoSobreAData, acao: string, decisao: Decisao): Promise<RecorrenciaDto> {
    const { ator, id, entrada, origem } = pedido;
    const chave = { organizacaoId: ator.organizacaoId, id };
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const antes = await this.deps.escrita.travarNaVersao(tx, chave, entrada.versao);
      const gravar = decisao(tx, antes);
      const justificativa = exigirJustificativa(entrada.justificativa);
      await gravar(justificativa);
      const depois = await this.deps.escrita.reler(tx, chave);
      const retrato = retratoDaDecisao({ antes, depois, data: entrada.data, justificativa });
      await this.deps.escrita.auditar(tx, { ator, origem, acao, id, ...retrato });
      const visao = await this.deps.visao.de(tx, ator);
      await this.deps.geracao.pedir(tx, depois, visao);
      return this.deps.mapper.paraDto(depois, visao);
    });
  }

  /** Sem data, acabou: quem encerra é o sistema, na transação da pessoa, com auditoria própria. */
  private async avancar(tx: Tx, pedido: PedidoSobreAData, proxima: DataDeNegocio | null): Promise<void> {
    const { ator, id, entrada, origem } = pedido;
    const { versao } = entrada;
    if (proxima !== null) {
      const chave = { organizacaoId: ator.organizacaoId, id };
      const pulo = { chave, versaoLida: versao, proximaData: proxima };
      exigirGravada(await this.deps.recorrencias.avancarProximaData(tx, pulo));
      return;
    }
    await this.deps.executor.executar(tx, {
      maquina: maquinaDaRecorrencia,
      acao: 'encerrar',
      contexto: { temProximaData: false },
      alvo: { tabela: 'recorrencias', id },
      versao,
      ator,
      origem: 'sistema',
      requisicao: origem,
      campos: { ...SEM_BLOQUEIO, proxima_data: null },
    });
  }
}
