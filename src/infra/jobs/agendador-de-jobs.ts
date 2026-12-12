import PgBoss from 'pg-boss';
import type { Logger } from '../logger.js';
import type { RastreadorDeErros } from '../observabilidade/rastreador-de-erros.js';
import type { Job } from './job.js';

/** Todo agendamento do ZFlow segue o horário de Brasília (vencimentos, fechamento do dia). */
export const FUSO_DOS_JOBS = 'America/Sao_Paulo';

/**
 * Jobs recorrentes no pg-boss. O pg-boss cria e mantém o próprio schema, o que o usuário da API
 * (com RLS) não pode fazer: a conexão é a de migração. Os jobs em si abrem as próprias transações
 * pelo `Banco` (contexto de sistema).
 */
export class AgendadorDeJobs {
  private readonly boss: PgBoss;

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

  async iniciar(jobs: readonly Job[]): Promise<void> {
    await this.boss.start();
    for (const job of jobs) await this.registrar(job);
  }

  /** Espera os jobs em curso terminarem antes de soltar a conexão. */
  async parar(): Promise<void> {
    await this.boss.stop({ graceful: true, wait: true });
  }

  private async registrar(job: Job): Promise<void> {
    await this.boss.createQueue(job.nome);
    await this.boss.schedule(job.nome, job.agenda, {}, { tz: FUSO_DOS_JOBS });
    await this.boss.work(job.nome, async () => {
      await this.executar(job);
    });
  }

  /** Falha vai ao log e ao rastreador e é relançada: o pg-boss marca a falha e refaz. */
  private async executar(job: Job): Promise<void> {
    try {
      await job.executar();
    } catch (erro) {
      this.logger.error({ err: erro, job: job.nome }, 'falha no job');
      this.rastreador.capturar(erro, { job: job.nome });
      throw erro;
    }
  }
}
