// Apoio do pg-boss real (S7.3b, S7.5): o worker com as peças da composição e o outbox só da empresa do cenário. Quem
// usa apaga o schema `pgboss` antes de cada teste e desliga os workers depois.
import { inspect } from 'node:util';
import { expect, vi } from 'vitest';
import { montarDestinosDeExtrato } from '../../../composicao/extratos.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { AgendadorDeJobs } from '../../../infra/jobs/agendador-de-jobs.js';
import { criarLogger } from '../../../infra/logger.js';
import { RastreadorEmMemoria } from '../../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { DespachanteDoOutbox } from '../../../infra/outbox/despachante-do-outbox.js';
import { DestinoPorTipo } from '../../../infra/outbox/destino-por-tipo.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { OutboxRepository } from '../../../infra/outbox/outbox.repository.js';
import type { Cena } from './apoio-das-importacoes.js';

export const FILA = 'extratos.processar';
/** O pg-boss busca a cada 2 s. */
const ESPERA = { timeout: 25_000, interval: 100 };

export interface Worker {
  readonly agendador: AgendadorDeJobs;
  readonly rastreador: RastreadorEmMemoria;
  readonly log: string[];
  /** Os eventos da empresa que saíram do outbox. */
  readonly entregues: EventoDoOutbox[];
  readonly destino: DestinoDeEventos;
  readonly despachante: DespachanteDoOutbox;
}

const ligados: AgendadorDeJobs[] = [];
const IGNORAR: DestinoDeEventos = { entregar: async () => Promise.resolve() };

/** O worker com as peças da composição. Só os eventos da empresa vão à fila: os de outros testes, não. */
export async function ligar({ organizacaoId, tarefa, container: { banco } }: Cena): Promise<Worker> {
  const rastreador = new RastreadorEmMemoria();
  const log: string[] = [];
  const logger = criarLogger('info', { write: (linha) => void log.push(linha) });
  const agendador = new AgendadorDeJobs(process.env.TEST_DATABASE_URL_MIGRACAO ?? '', logger, rastreador);
  ligados.push(agendador);
  await agendador.iniciar([], [tarefa]);
  const porTipo = new DestinoPorTipo(new Map(montarDestinosDeExtrato(agendador)), IGNORAR);
  const entregues: EventoDoOutbox[] = [];
  const destino: DestinoDeEventos = {
    entregar: async (evento) => {
      if (evento.organizacaoId !== organizacaoId) return;
      entregues.push(evento);
      await porTipo.entregar(evento);
    },
  };
  const outbox = new OutboxRepository();
  const despachante = new DespachanteDoOutbox({ banco, outbox, destino, logger, rastreador });
  return { agendador, rastreador, log, entregues, destino, despachante };
}

export async function esvaziarOutbox({ despachante }: Worker): Promise<void> {
  let lote = await despachante.publicarLote();
  while (lote.entregues > 0) lote = await despachante.publicarLote();
}

interface NoPgBoss {
  readonly state: string;
  readonly dados: unknown;
  readonly output: unknown;
}

export async function naFila(): Promise<NoPgBoss[]> {
  const { rows } = await dono.query<NoPgBoss>(
    'select state::text, data as dados, output from pgboss.job where name = $1 order by created_on',
    [FILA],
  );
  return rows;
}

export const esperarEstados = async (...estados: string[]): Promise<void> =>
  vi.waitFor(async () => {
    expect((await naFila()).map(({ state }) => state)).toEqual(estados);
  }, ESPERA);

/** Os erros por inteiro, com as causas aninhadas: o JSON de um `Error` não as mostra. */
export const errosDe = ({ rastreador }: Worker): string =>
  inspect(rastreador.erros, { depth: null, maxStringLength: null });

export async function apagarFila(): Promise<void> {
  await dono.query('drop schema if exists pgboss cascade');
}

export async function desligarWorkers(): Promise<void> {
  for (const agendador of ligados.splice(0)) await agendador.parar();
}
