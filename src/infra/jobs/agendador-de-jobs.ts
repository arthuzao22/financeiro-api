import PgBoss from 'pg-boss';
import type { Logger } from '../logger.js';
import type { RastreadorDeErros } from '../observabilidade/rastreador-de-erros.js';
import { uuidDaChave } from '../ids/uuid-de-chave.js';
import type { Job } from './job.js';
import type {
  EnfileiradorDeJobs,
  PedidoDeJob,
  PoliticaDeRetentativa,
  TarefaDaFila,
} from './tarefa-da-fila.js';

/** Todo agendamento do ZFlow segue o horário de Brasília (vencimentos, fechamento do dia). */
export const FUSO_DOS_JOBS = 'America/Sao_Paulo';

/**
 * Jobs recorrentes e filas sob demanda (`TarefaDaFila`, com retentativa) no pg-boss. O pg-boss
 * cria e mantém o próprio schema, o que o usuário da API (com RLS) não pode fazer: a conexão é a
 * de migração. Os jobs em si abrem as próprias transações pelo `Banco`, no contexto de que
 * precisam (sistema ou o usuário do pedido).
 */
export class AgendadorDeJobs implements EnfileiradorDeJobs {
  private readonly boss: PgBoss;
  private readonly retentativas = new Map<string, PoliticaDeRetentativa>();

  constructor(
    urlConexao: string,
    private readonly logger: Logger,
    private readonly rastreador: RastreadorDeErros,
  ) {
    this.boss = new PgBoss(urlConexao);
    this.boss.on('error', (erro) => {
      this.logger.error({ err: erro }, 'erro no pg-boss');
    });
  }

  /** As filas vêm antes: um job agendado pode disparar assim que se registra e enfileirar nelas. */
  async iniciar(jobs: readonly Job[], tarefas: readonly TarefaDaFila[] = []): Promise<void> {
    await this.boss.start();
    for (const tarefa of tarefas) await this.registrarTarefa(tarefa);
    for (const job of jobs) await this.registrar(job);
  }

  /**
   * Enfileira com o id derivado da `chaveUnica` (o pg-boss ignora o id repetido) e a retentativa
   * da fila (vale também se a fila já existia com outra configuração). Só depois do `iniciar`.
   */
  async enfileirar(pedido: PedidoDeJob): Promise<void> {
    const { fila, dados, chaveUnica } = pedido;
    const retentativa = this.retentativas.get(fila);
    await this.boss.send(fila, dados, {
      id: uuidDaChave(`${fila}:${chaveUnica}`),
      singletonKey: chaveUnica,
      ...(retentativa === undefined ? {} : opcoesDeRetentativa(retentativa)),
    });
  }

  /** Espera os jobs em curso terminarem antes de soltar a conexão. */
  async parar(): Promise<void> {
    await this.boss.stop({ graceful: true, wait: true });
  }

  private async registrar(job: Job): Promise<void> {
    const retentativa = opcoesDeRetentativa(job.retentativa);
    await this.boss.createQueue(job.nome, { name: job.nome, ...retentativa });
    await this.boss.schedule(job.nome, job.agenda, {}, { tz: FUSO_DOS_JOBS, ...retentativa });
    await this.boss.work(job.nome, async () => {
      await this.executar(job);
    });
  }

  private async registrarTarefa(tarefa: TarefaDaFila): Promise<void> {
    const { fila, retentativa } = tarefa;
    this.retentativas.set(fila, retentativa);
    await this.boss.createQueue(fila, { name: fila, ...opcoesDeRetentativa(retentativa) });
    const executar = async (dados: unknown): Promise<void> => tarefa.executar(dados);
    await this.boss.work(fila, async (lote) => {
      for (const item of lote) await this.executar({ nome: fila, executar: async () => executar(item.data) });
    });
  }

  /** Falha vai ao log e ao rastreador e é relançada: o pg-boss marca a falha e refaz. */
  private async executar(job: Pick<Job, 'nome' | 'executar'>): Promise<void> {
    try {
      await job.executar();
    } catch (erro) {
      this.logger.error({ err: erro, job: job.nome }, 'falha no job');
      this.rastreador.capturar(erro, { job: job.nome });
      throw erro;
    }
  }
}

function opcoesDeRetentativa(retentativa: PoliticaDeRetentativa): PgBoss.RetryOptions {
  return {
    retryLimit: retentativa.tentativas,
    retryDelay: retentativa.intervaloSegundos,
    retryBackoff: true,
  };
}
