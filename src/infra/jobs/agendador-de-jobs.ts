import PgBoss from 'pg-boss';
import { z } from 'zod';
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

const DadosDoPedido = z.record(z.string(), z.string());

/**
 * Jobs recorrentes e filas sob demanda (`TarefaDaFila`, com retentativa) no pg-boss. O pg-boss
 * cria e mantém o próprio schema, o que o usuário da API (com RLS) não pode fazer: a conexão é a
 * de migração. Os jobs em si abrem as próprias transações pelo `Banco`, no contexto de que
 * precisam (sistema ou o usuário do pedido).
 */
export class AgendadorDeJobs implements EnfileiradorDeJobs {
  private readonly boss: PgBoss;
  private readonly opcoes = new Map<string, PgBoss.RetryOptions & { deadLetter?: string }>();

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
   * Enfileira com o id derivado da `chaveUnica` (o pg-boss ignora o id repetido) e as opções
   * da fila (valem também se a fila já existia com outra configuração). Só depois do `iniciar`.
   */
  async enfileirar(pedido: PedidoDeJob): Promise<void> {
    const { fila, dados, chaveUnica } = pedido;
    await this.boss.send(fila, dados, {
      id: uuidDaChave(`${fila}:${chaveUnica}`),
      singletonKey: chaveUnica,
      ...this.opcoes.get(fila),
    });
  }

  /** Espera os jobs em curso terminarem antes de soltar a conexão. */
  async parar(): Promise<void> {
    await this.boss.stop({ graceful: true, wait: true });
  }

  private async registrar(job: Job): Promise<void> {
    const opcoes = opcoesDoJob(job);
    await this.boss.createQueue(job.nome, { name: job.nome, ...opcoes });
    // O agendamento leva as opções: a fila que já existe não muda no `createQueue`.
    await this.boss.schedule(job.nome, job.agenda, {}, { tz: FUSO_DOS_JOBS, ...opcoes });
    await this.boss.work(job.nome, async () => {
      await this.executar(job);
    });
  }

  private async registrarTarefa(tarefa: TarefaDaFila): Promise<void> {
    const { fila, retentativa, aoEsgotar } = tarefa;
    const opcoes = opcoesDeRetentativa(retentativa);
    const mortos = aoEsgotar === undefined ? {} : await this.registrarEsgotados(tarefa, aoEsgotar);
    this.opcoes.set(fila, { ...opcoes, ...mortos });
    await this.boss.createQueue(fila, { name: fila, ...opcoes, ...mortos });
    await this.trabalhar(fila, async ({ data }) => tarefa.executar(data));
  }

  /**
   * O pg-boss põe na fila de mortos, na mesma transação em que marca a falha definitiva, mas refaz o morto sem
   * esperar entre as tentativas. Por isso ele só é repassado à fila de `aoEsgotar`, que tem a retentativa dela.
   */
  private async registrarEsgotados(
    { fila, retentativa }: TarefaDaFila,
    aoEsgotar: TarefaDaFila,
  ): Promise<{ deadLetter: string }> {
    const deadLetter = `${fila}.esgotados`;
    await this.registrarTarefa(aoEsgotar);
    await this.boss.createQueue(deadLetter, { name: deadLetter, ...opcoesDeRetentativa(retentativa) });
    await this.trabalhar(deadLetter, async ({ id, data }) =>
      this.enfileirar({ fila: aoEsgotar.fila, dados: DadosDoPedido.parse(data), chaveUnica: id }),
    );
    return { deadLetter };
  }

  private async trabalhar(fila: string, executar: (item: PgBoss.Job) => Promise<void>): Promise<void> {
    await this.boss.work(fila, async (lote: PgBoss.Job[]) => {
      for (const item of lote) await this.executar({ nome: fila, executar: async () => executar(item) });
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

function opcoesDoJob({ retentativa, prazoSegundos }: Job): PgBoss.RetryOptions & PgBoss.ExpirationOptions {
  const prazo = prazoSegundos === undefined ? {} : { expireInSeconds: prazoSegundos };
  return { ...opcoesDeRetentativa(retentativa), ...prazo };
}

function opcoesDeRetentativa(retentativa: PoliticaDeRetentativa): PgBoss.RetryOptions {
  return {
    retryLimit: retentativa.tentativas,
    retryDelay: retentativa.intervaloSegundos,
    retryBackoff: true,
  };
}
