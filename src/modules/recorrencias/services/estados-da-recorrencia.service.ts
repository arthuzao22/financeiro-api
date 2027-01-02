import type { Ator } from '../../../domain/permissoes/ator.js';
import { datasPuladas, proximaDataAoRetomar } from '../../../domain/recorrencias/decisao-da-proxima-data.js';
import { pulouCobranca } from '../../../domain/recorrencias/justificativa-da-recorrencia.js';
import {
  type AcaoDaRecorrencia,
  maquinaDaRecorrencia,
} from '../../../domain/recorrencias/recorrencia.maquina.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { ContextoDaAuditoria } from '../../../infra/transicoes/pedido-transicao.js';
import type { CamposExtras } from '../../../infra/transicoes/tabelas-com-estado.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type {
  RecorrenciaDto,
  RecorrenciaMapper,
  RecorrenciaRetomadaDto,
} from '../mappers/recorrencia.mapper.js';
import type { EntradaMudarEstado } from '../validators/mudar-estado.validator.js';
import type { EscritaEmRecorrenciaService } from './escrita-em-recorrencia.service.js';
import { justificativaDaMudanca, type MotivoDaJustificativa } from './justificativa-da-mudanca.js';
import type { RecorrenciaCompleta } from './leitura-de-recorrencias.js';
import type { PedidoDeGeracao } from './pedido-de-geracao.js';
import { SEM_BLOQUEIO } from './sem-bloqueio.js';
import type { VisaoDeRecorrencias, VisaoNaEmpresa } from './visao-de-recorrencias.js';

/** Quantas datas puladas a retomada devolve. */
export const MAXIMO_DE_PULADAS = 100;

export interface DependenciasDosEstados {
  readonly banco: Banco;
  readonly escrita: EscritaEmRecorrenciaService;
  readonly executor: Pick<ExecutorDeTransicao, 'executar'>;
  readonly visao: VisaoDeRecorrencias;
  /** Gera na hora, em segundo plano, o que a escrita deixou no prazo (D117 i). */
  readonly geracao: Pick<PedidoDeGeracao, 'pedir'>;
  readonly mapper: RecorrenciaMapper;
}

export interface PedidoDeEstado {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: EntradaMudarEstado;
  readonly origem: OrigemRequisicao;
}

interface Transicao {
  readonly acao: AcaoDaRecorrencia;
  readonly temProximaData: boolean;
  readonly campos: CamposExtras;
  /** O que torna a justificativa obrigatória. */
  readonly motivos?: readonly MotivoDaJustificativa[];
  readonly auditado?: ContextoDaAuditoria['depois'];
}

interface EmCurso {
  readonly antes: RecorrenciaCompleta;
  readonly visao: VisaoNaEmpresa;
  /** Muda o estado, audita e relê. */
  readonly mudar: (transicao: Transicao) => Promise<RecorrenciaCompleta>;
}

/** O que a transição pode trocar, como estava, com os nomes das colunas que o executor audita. */
const retratoDoAntes = (antes: RecorrenciaCompleta): NonNullable<ContextoDaAuditoria['antes']> => ({
  proxima_data: antes.proximaData?.paraTexto() ?? null,
  bloqueio_codigo: antes.bloqueio?.codigo ?? null,
  duplicidade_confirmada_por: antes.duplicidadeConfirmadaPor,
});

/**
 * Pausar, retomar e cancelar (S8.3c, D119 b a d), numa transação: trava e versão → justificativa (422, só ao
 * retomar pulando cobrança) → máquina, que recusa o estado (409 `transicao_invalida`) e a falta de data ao
 * retomar (422) → gravação e auditoria, pelo executor. Os títulos já gerados ficam como estão.
 */
export class EstadosDaRecorrenciaService {
  constructor(private readonly deps: DependenciasDosEstados) {}

  /** A próxima data continua marcada. */
  async pausar(pedido: PedidoDeEstado): Promise<RecorrenciaDto> {
    return this.transicionar(pedido, async ({ mudar, visao }) => {
      const depois = await mudar({ acao: 'pausar', temProximaData: true, campos: SEM_BLOQUEIO });
      return this.deps.mapper.paraDto(depois, visao);
    });
  }

  async cancelar(pedido: PedidoDeEstado): Promise<RecorrenciaDto> {
    return this.transicionar(pedido, async ({ mudar, visao }) => {
      const campos = { ...SEM_BLOQUEIO, proxima_data: null };
      const depois = await mudar({ acao: 'cancelar', temProximaData: false, campos });
      return this.deps.mapper.paraDto(depois, visao);
    });
  }

  /** Sem data, ou se não está pausada, nada é pulado, e é a máquina que recusa. */
  async retomar(pedido: PedidoDeEstado): Promise<RecorrenciaRetomadaDto> {
    return this.transicionar(pedido, async ({ mudar, antes, visao }) => {
      const limite = MAXIMO_DE_PULADAS;
      const ate = proximaDataAoRetomar(antes, visao.hoje);
      const datas = ate === null ? [] : datasPuladas(antes, { ate, quantas: limite + 1 });
      const depois = await mudar({
        acao: 'retomar',
        temProximaData: ate !== null,
        campos: { proxima_data: ate?.paraTexto() ?? null },
        motivos: pulouCobranca(antes.tipo, datas) ? ['datas_puladas'] : [],
        auditado: {
          datas_puladas: datas.slice(0, limite).map((data) => data.paraTexto()),
          ha_mais: datas.length > limite,
        },
      });
      return this.deps.mapper.retomadaParaDto(depois, { datas, limite }, visao);
    });
  }

  private async transicionar<T>(pedido: PedidoDeEstado, passo: (emCurso: EmCurso) => Promise<T>): Promise<T> {
    const { ator, id, entrada } = pedido;
    const chave = { organizacaoId: ator.organizacaoId, id };
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const antes = await this.deps.escrita.travarNaVersao(tx, chave, entrada.versao);
      const visao = await this.deps.visao.de(tx, ator);
      const mudar = async (transicao: Transicao): Promise<RecorrenciaCompleta> => {
        const auditoria = { antes: retratoDoAntes(antes), depois: transicao.auditado ?? {} };
        await this.executar(tx, pedido, { ...transicao, auditoria });
        const depois = await this.deps.escrita.reler(tx, chave);
        await this.deps.geracao.pedir(tx, depois, visao);
        return depois;
      };
      return passo({ antes, visao, mudar });
    });
  }

  private async executar(
    tx: Tx,
    { ator, id, entrada, origem }: PedidoDeEstado,
    transicao: Transicao & { readonly auditoria: ContextoDaAuditoria },
  ): Promise<void> {
    const { acao, temProximaData, campos, auditoria, motivos = [] } = transicao;
    await this.deps.executor.executar(tx, {
      maquina: maquinaDaRecorrencia,
      acao,
      contexto: { temProximaData },
      alvo: { tabela: 'recorrencias', id },
      versao: entrada.versao,
      ator,
      origem: 'painel',
      requisicao: origem,
      justificativa: justificativaDaMudanca(motivos, entrada.justificativa) ?? '',
      campos,
      auditoria,
    });
  }
}
