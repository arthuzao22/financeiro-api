import type { PoliticaDeRetentativa } from './tarefa-da-fila.js';

/**
 * Um job agendado (`src/jobs/*.job.ts`): o `worker.ts` registra cada um no `AgendadorDeJobs`.
 * Com mais de um worker, cada disparo roda em um só (pg-boss).
 */
export interface Job {
  /** Nome da fila, ex.: `recorrencias.gerar`. */
  readonly nome: string;
  /** Expressão cron no fuso `America/Sao_Paulo` (a menor granularidade é 1 minuto). */
  readonly agenda: string;
  /** Lançar erro refaz o job, então `executar` precisa tolerar repetição. */
  readonly retentativa: PoliticaDeRetentativa;
  executar(): Promise<unknown>;
}
