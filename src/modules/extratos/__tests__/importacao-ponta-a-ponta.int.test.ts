// S7.3b (QA) · POST /importacoes → outbox → pg-boss real → job extratos.processar → GET: evento repetido, dois
// workers e a retentativa. As tentativas esgotadas estão em extratos-na-fila. O schema `pgboss` é apagado antes.
import { inspect } from 'node:util';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { montarDestinosDeExtrato } from '../../../composicao/extratos.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { statusDe } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { AgendadorDeJobs } from '../../../infra/jobs/agendador-de-jobs.js';
import { criarLogger } from '../../../infra/logger.js';
import { RastreadorEmMemoria } from '../../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { DespachanteDoOutbox } from '../../../infra/outbox/despachante-do-outbox.js';
import { DestinoPorTipo } from '../../../infra/outbox/destino-por-tipo.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { OutboxRepository } from '../../../infra/outbox/outbox.repository.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  type Cena,
  criarOk,
  encerrarBancadas,
  enviar,
  linhasGravadas,
  novaBancada,
  novaCena,
  ofx,
  previa,
} from './apoio-das-importacoes.js';

const FILA = 'extratos.processar';
/** O pg-boss busca a cada 2 s. */
const ESPERA = { timeout: 25_000, interval: 100 };
const SEGREDO = 'SEGREDO DO EXTRATO';
const ARQUIVO = ofx([
  { valor: 150_000n, fitid: 'A1', memo: SEGREDO },
  { valor: -1_290n, fitid: 'A2', memo: 'TARIFA' },
]);

interface Worker {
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
async function ligar({ organizacaoId, tarefa, container: { banco } }: Cena): Promise<Worker> {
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

async function esvaziarOutbox({ despachante }: Worker): Promise<void> {
  let lote = await despachante.publicarLote();
  while (lote.entregues > 0) lote = await despachante.publicarLote();
}

interface NoPgBoss {
  readonly state: string;
  readonly dados: unknown;
  readonly output: unknown;
}

async function naFila(): Promise<NoPgBoss[]> {
  const { rows } = await dono.query<NoPgBoss>(
    'select state::text, data as dados, output from pgboss.job where name = $1 order by created_on',
    [FILA],
  );
  return rows;
}

const esperarEstados = async (...estados: string[]): Promise<void> =>
  vi.waitFor(async () => {
    expect((await naFila()).map(({ state }) => state)).toEqual(estados);
  }, ESPERA);

const pedir = async (cena: Cena): Promise<string> =>
  (await criarOk(cena, { arquivoId: await enviar(cena, ARQUIVO) })).id;

/** Os erros por inteiro, com as causas aninhadas: o JSON de um `Error` não as mostra. */
const errosDe = ({ rastreador }: Worker): string =>
  inspect(rastreador.erros, { depth: null, maxStringLength: null });

beforeEach(async () => {
  await dono.query('drop schema if exists pgboss cascade');
});
afterEach(async () => {
  for (const agendador of ligados.splice(0)) await agendador.parar();
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

describe('do POST à prévia, no pg-boss real', () => {
  it('um job só com ids; o evento entregue de novo não vira outro', async () => {
    const cena = await novaCena(novaBancada());
    const worker = await ligar(cena);
    const id = await pedir(cena);
    await esvaziarOutbox(worker);
    await esperarEstados('completed');
    const [criada] = worker.entregues;
    if (criada === undefined) throw new Error('O evento da criação não saiu do outbox.');
    await worker.destino.entregar(criada);
    await esvaziarOutbox(worker);
    const tipos = worker.entregues.map(({ tipo }) => tipo);
    expect(tipos).toEqual(['importacao.criada', 'importacao.criada', 'importacao.status_alterado']);

    const { organizacaoId, usuarioId } = cena;
    const jobs = await naFila();
    expect(jobs.map(({ dados }) => dados)).toEqual([{ importacaoId: id, organizacaoId, usuarioId }]);
    const { dados } = await previa(cena, id);
    expect(dados).toMatchObject({ status: 'pronta', versao: 2, contadores: { novas: 2 } });
    expect(dados.linhas.map(({ valor }) => valor)).toEqual(['1500.00', '-12.90']);
    expect(worker.rastreador.erros).toEqual([]);
    const payloads = worker.entregues.map(({ payload }) => payload);
    expect(JSON.stringify([worker.log, jobs, payloads])).not.toContain(SEGREDO);
  }, 60_000);

  it('dois workers, dois jobs da mesma importação: uma prévia só, sem falha', async () => {
    const cena = await novaCena(novaBancada());
    const [um, dois] = [await ligar(cena), await ligar(cena)];
    const importacaoId = await pedir(cena);
    const dados = { importacaoId, organizacaoId: cena.organizacaoId, usuarioId: cena.usuarioId };
    await Promise.all([
      um.agendador.enfileirar({ fila: FILA, dados, chaveUnica: 'primeira' }),
      dois.agendador.enfileirar({ fila: FILA, dados, chaveUnica: 'segunda' }),
    ]);
    await esperarEstados('completed', 'completed');
    expect(await linhasGravadas(importacaoId)).toBe(2);
    expect((await previa(cena, importacaoId)).dados).toMatchObject({ status: 'pronta', versao: 2 });
    expect([...um.rastreador.erros, ...dois.rastreador.erros]).toEqual([]);
  }, 60_000);

  it('o banco recusa a prévia: nada do extrato fica na fila nem no log, e a nova tentativa grava', async () => {
    const cena = await novaCena(novaBancada());
    const worker = await ligar(cena);
    const id = await pedir(cena);
    // A conversão falha com a descrição na mensagem. Numa checagem comum, o RLS já faz o Postgres omitir a linha.
    await dono.query(
      `alter table importacao_linhas add constraint teste_fila_ck
         check (case when organizacao_id = '${cena.organizacaoId}' then descricao::int > 0 else true end)`,
    );
    try {
      await esvaziarOutbox(worker);
      await esperarEstados('retry');
    } finally {
      await dono.query('alter table importacao_linhas drop constraint teste_fila_ck');
    }
    const saiu = JSON.stringify([worker.log, errosDe(worker), await naFila()]);
    expect(saiu).not.toContain(SEGREDO);
    expect(saiu).toContain('o banco não gravou a prévia');
    expect([await statusDe(id), await linhasGravadas(id)]).toEqual(['processando', 0]);

    await dono.query('update pgboss.job set start_after = now() where name = $1', [FILA]);
    await esperarEstados('completed');
    expect([await statusDe(id), await linhasGravadas(id)]).toEqual(['pronta', 2]);
  }, 60_000);
});
