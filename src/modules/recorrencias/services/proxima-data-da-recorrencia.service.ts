import type { Ator } from '../../../domain/permissoes/ator.js';
import { datasPuladas } from '../../../domain/recorrencias/datas-puladas.js';
import {
  exigirAtrasoAConferir,
  exigirConfirmavel,
  proximaDataAoPular,
  proximaDataAoPularAtrasadas,
} from '../../../domain/recorrencias/decisao-da-proxima-data.js';
import { maquinaDaRecorrencia } from '../../../domain/recorrencias/recorrencia.maquina.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import { exigirJustificativa } from '../../../shared/validators/justificativa.js';
import type {
  RecorrenciaDto,
  RecorrenciaMapper,
  RecorrenciaRetomadaDto,
} from '../mappers/recorrencia.mapper.js';
import type { ChaveDaRecorrencia, RecorrenciasRepository } from '../repositories/recorrencias.repository.js';
import type { EntradaDecidirData } from '../validators/decidir-data.validator.js';
import type { EntradaGerarAtrasadas } from '../validators/gerar-atrasadas.validator.js';
import type { EntradaPularAtrasadas } from '../validators/pular-atrasadas.validator.js';
import { exigirGravada } from './conflitos-da-recorrencia.js';
import type { EscritaEmRecorrenciaService } from './escrita-em-recorrencia.service.js';
import type { RecorrenciaCompleta } from './leitura-de-recorrencias.js';
import type { PedidoDeGeracao } from './pedido-de-geracao.js';
import { type Retrato, retratoDaDecisao, retratoDasPuladas } from './retratos-da-recorrencia.js';
import { SEM_BLOQUEIO } from './sem-bloqueio.js';
import type { VisaoDeRecorrencias, VisaoNaEmpresa } from './visao-de-recorrencias.js';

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

interface Pedido<E extends { readonly versao: number }> {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: E;
  readonly origem: OrigemRequisicao;
}

export type PedidoSobreAData = Pedido<EntradaDecidirData>;
export type PedidoDeGerarAtrasadas = Pedido<EntradaGerarAtrasadas>;
export type PedidoDePularAtrasadas = Pedido<EntradaPularAtrasadas>;

/** A chave e a versão que toda escrita leva. */
const escritaDe = ({
  ator,
  id,
  entrada,
}: Pedido<{ readonly versao: number }>): {
  readonly chave: ChaveDaRecorrencia;
  readonly versaoLida: number;
} => ({
  chave: { organizacaoId: ator.organizacaoId, id },
  versaoLida: entrada.versao,
});

interface EmCurso {
  readonly tx: Tx;
  readonly antes: RecorrenciaCompleta;
  readonly visao: VisaoNaEmpresa;
  /** Depois de gravar: relê, audita e pede a geração. */
  readonly concluir: (acao: string, decidido: Retrato) => Promise<RecorrenciaCompleta>;
}

/**
 * O que a pessoa decide sobre a próxima data (S8.3c, D119 e, f) e as atrasadas (D121), numa transação: trava e
 * versão → estado (422) e data (409) → justificativa (422) → gravação → auditoria. Não é campo sensível: quem
 * decide não fica impedido de aprovar. Quem gera é o worker, logo depois se a data já está no prazo.
 */
export class ProximaDataDaRecorrenciaService {
  constructor(private readonly deps: DependenciasDaProximaData) {}

  async pular(pedido: PedidoSobreAData): Promise<RecorrenciaDto> {
    return this.decidir(pedido, async ({ tx, antes, visao, concluir }) => {
      const { data, justificativa: texto } = pedido.entrada;
      const proximaData = proximaDataAoPular(antes, data);
      const justificativa = exigirJustificativa(texto);
      await this.avancar(tx, pedido, proximaData);
      const decidido = { data: data.paraTexto(), justificativa };
      return this.deps.mapper.paraDto(await concluir('recorrencia.pular_data', decidido), visao);
    });
  }

  async confirmarDuplicidade(pedido: PedidoSobreAData): Promise<RecorrenciaDto> {
    return this.decidir(pedido, async ({ tx, antes, visao, concluir }) => {
      const { data, justificativa: texto } = pedido.entrada;
      exigirConfirmavel(antes, data);
      const justificativa = exigirJustificativa(texto);
      const gravou = await this.deps.recorrencias.confirmarDuplicidade(tx, {
        ...escritaDe(pedido),
        confirmadaPor: pedido.ator.noBanco().usuarioId,
        justificativa,
        liberaAtrasoAte: data.menorQue(visao.hoje) ? data : null,
      });
      exigirGravada(gravou);
      const decidido = { data: data.paraTexto(), justificativa };
      return this.deps.mapper.paraDto(await concluir('recorrencia.confirmar_duplicidade', decidido), visao);
    });
  }

  /** Libera as datas vencidas até hoje; cada título ainda passa por todas as conferências (D121 b). */
  async gerarAtrasadas(pedido: PedidoDeGerarAtrasadas): Promise<RecorrenciaDto> {
    return this.decidir(pedido, async ({ tx, antes, visao, concluir }) => {
      exigirAtrasoAConferir(antes);
      const liberacao = { ...escritaDe(pedido), ate: visao.hoje };
      exigirGravada(await this.deps.recorrencias.liberarAtraso(tx, liberacao));
      return this.deps.mapper.paraDto(await concluir('recorrencia.gerar_atrasadas', {}), visao);
    });
  }

  /** Segue da primeira data de hoje em diante; as puladas não gastam a quantidade (D121 c). */
  async pularAtrasadas(pedido: PedidoDePularAtrasadas): Promise<RecorrenciaRetomadaDto> {
    return this.decidir(pedido, async ({ tx, antes, visao, concluir }) => {
      const proximaData = proximaDataAoPularAtrasadas(antes, visao.hoje);
      const justificativa = exigirJustificativa(pedido.entrada.justificativa);
      const puladas = datasPuladas(antes, visao.hoje);
      await this.avancar(tx, pedido, proximaData);
      const decidido = { ...retratoDasPuladas(puladas), justificativa };
      const depois = await concluir('recorrencia.pular_atrasadas', decidido);
      return this.deps.mapper.retomadaParaDto(depois, puladas, visao);
    });
  }

  private async decidir<T>(
    pedido: Pedido<{ readonly versao: number }>,
    passo: (emCurso: EmCurso) => Promise<T>,
  ): Promise<T> {
    const { ator, id, origem } = pedido;
    const { chave, versaoLida } = escritaDe(pedido);
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const antes = await this.deps.escrita.travarNaVersao(tx, chave, versaoLida);
      const visao = await this.deps.visao.de(tx, ator);
      const concluir: EmCurso['concluir'] = async (acao, decidido) => {
        const depois = await this.deps.escrita.reler(tx, chave);
        const retrato = retratoDaDecisao({ antes, depois, decidido });
        await this.deps.escrita.auditar(tx, { ator, origem, acao, id, ...retrato });
        await this.deps.geracao.pedir(tx, depois, visao);
        return depois;
      };
      return passo({ tx, antes, visao, concluir });
    });
  }

  /** Sem data, acabou: quem encerra é o sistema, na transação da pessoa, com auditoria própria. */
  private async avancar(
    tx: Tx,
    pedido: Pedido<{ readonly versao: number }>,
    proxima: DataDeNegocio | null,
  ): Promise<void> {
    const { ator, id, entrada, origem } = pedido;
    if (proxima !== null) {
      const pulo = { ...escritaDe(pedido), proximaData: proxima };
      exigirGravada(await this.deps.recorrencias.avancarProximaData(tx, pulo));
      return;
    }
    await this.deps.executor.executar(tx, {
      maquina: maquinaDaRecorrencia,
      acao: 'encerrar',
      contexto: { temProximaData: false },
      alvo: { tabela: 'recorrencias', id },
      versao: entrada.versao,
      ator,
      origem: 'sistema',
      requisicao: origem,
      campos: { ...SEM_BLOQUEIO, proxima_data: null },
    });
  }
}
