// S5.6e (QA) · o resumo diário no pg-boss real: agenda, job → fila → tarefa → e-mail, reexecução no mesmo dia e
// retentativa; e o tempo do job em volume (D66 b). O schema `pgboss` é apagado antes, como em emails-de-auth.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { AgendadorDeJobs } from '../../../infra/jobs/agendador-de-jobs.js';
import type { PedidoDeJob } from '../../../infra/jobs/tarefa-da-fila.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { type Bancada, bancada, emailDe, numeroDo } from './apoio-de-lembretes.js';
import { variosPendentes } from './apoio-de-lote.js';
import { encherDeAprovadores } from './apoio-de-regras.js';
import { recebidasPor } from './apoio-de-avisos.js';
import { type Elenco, elenco, pendenteDe } from './apoio-do-elenco.js';

const JOB = 'aprovacoes.lembrar';
const FILA = 'aprovacoes.enviar-lembrete';
/** O pg-boss busca a cada 2 s. */
const ESPERA = { timeout: 25_000, interval: 100 };

interface NaFila extends Bancada {
  readonly agendador: AgendadorDeJobs;
}

const ligados: AgendadorDeJobs[] = [];

/** Job e tarefa no pg-boss. Só os pedidos da empresa vão à fila: as outras do banco não atrasam o teste. */
async function ligar({ empresa }: Elenco): Promise<NaFila> {
  const enfileirar = async (pedido: PedidoDeJob): Promise<void> => {
    if (pedido.dados.organizacaoId === empresa) await agendador.enfileirar(pedido);
  };
  const b = bancada({ fila: { enfileirar } });
  const url = process.env.TEST_DATABASE_URL_MIGRACAO ?? '';
  const agendador = new AgendadorDeJobs(url, b.logger, b.rastreador);
  ligados.push(agendador);
  await agendador.iniciar([b.job], [b.tarefa]);
  return { ...b, agendador };
}

/** Adianta o job, como se fossem 08h; `vez` distingue os disparos. */
const disparar = async ({ agendador }: NaFila, vez: string): Promise<void> =>
  agendador.enfileirar({ fila: JOB, dados: {}, chaveUnica: vez });

interface Linha {
  readonly state: string;
  readonly tentativas: number;
  readonly limite: number;
  readonly espera: number;
  readonly output: unknown;
}

async function naFila(nome: string): Promise<Linha[]> {
  const { rows } = await dono.query<Linha>(
    `select state::text, retry_count as tentativas, retry_limit as limite, retry_delay as espera, output
       from pgboss.job where name = $1 order by created_on`,
    [nome],
  );
  return rows;
}

async function esperarEstados(nome: string, estados: readonly string[]): Promise<void> {
  await vi.waitFor(async () => {
    expect((await naFila(nome)).map(({ state }) => state)).toEqual(estados);
  }, ESPERA);
}

/** Vence a espera da retentativa, sem aguardar os minutos dela. */
const adiantar = async (nome: string): Promise<unknown> =>
  dono.query(`update pgboss.job set start_after = now() where name = $1 and state = 'retry'`, [nome]);

beforeEach(async () => {
  await dono.query('drop schema if exists pgboss cascade');
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const agendador of ligados.splice(0)) await agendador.parar();
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('pg-boss real', () => {
  it('job → fila → e-mail; rodar de novo no mesmo dia não reenvia; a agenda é 08h de Brasília', async () => {
    const e = await elenco([[['ana', 'bia']]]);
    await variosPendentes(e.m, 2);
    const b = await ligar(e);
    const { rows } = await dono.query('select name, cron, timezone from pgboss.schedule');
    expect(rows).toEqual([{ name: JOB, cron: '0 8 * * *', timezone: 'America/Sao_Paulo' }]);

    await disparar(b, 'primeira');
    await esperarEstados(JOB, ['completed']);
    await esperarEstados(FILA, ['completed', 'completed']);
    const { enviados } = b.enviador;
    const esperados = [await emailDe(e.ana), await emailDe(e.bia)].sort();
    expect(enviados.map(({ para }) => para).sort()).toEqual(esperados);
    expect(enviados.map((email) => numeroDo([email]))).toEqual([2, 2]);

    await pendenteDe(e, '9500.00');
    await disparar(b, 'segunda');
    await esperarEstados(JOB, ['completed', 'completed']);
    await esperarEstados(FILA, ['completed', 'completed']);
    expect(b.enviador.tentativas).toBe(2);
    expect(b.rastreador.erros).toEqual([]);
  }, 60_000);

  it('dois workers ligados → um e-mail só', async () => {
    const e = await elenco([[['ana']]]);
    await pendenteDe(e);
    const [um, dois] = [await ligar(e), await ligar(e)];
    await disparar(um, 'primeira');
    await disparar(dois, 'segunda');
    await esperarEstados(JOB, ['completed', 'completed']);
    await esperarEstados(FILA, ['completed']);
    expect(um.enviador.tentativas + dois.enviador.tentativas).toBe(1);
  }, 60_000);

  it('o SMTP recusa → volta para a retentativa, e o endereço não fica no log, no rastreador nem na fila', async () => {
    const e = await elenco([[['ana']]]);
    await pendenteDe(e);
    const para = await emailDe(e.ana);
    const b = await ligar(e);
    b.enviador.falha = Object.assign(new Error(`550 <${para}> recusado`), {
      code: 'EENVELOPE',
      rejected: [para],
    });
    await disparar(b, 'primeira');
    await esperarEstados(FILA, ['retry']);
    const [linha] = await naFila(FILA);
    expect(linha).toMatchObject({ limite: 3, espera: 300 });

    expect(b.rastreador.erros).toEqual([
      {
        erro: new Error('o e-mail não foi aceito (EENVELOPE)'),
        contexto: { job: FILA },
      },
    ]);
    expect(b.log).toHaveLength(1);
    const pilhas = b.rastreador.erros.map(({ erro }) => (erro instanceof Error ? erro.stack : ''));
    const gravado = JSON.stringify([b.log, pilhas, b.rastreador.erros, linha]);
    expect(gravado).toContain('EENVELOPE');
    expect(gravado).not.toContain(para);
    expect(gravado).not.toContain('@teste.local');

    b.enviador.falha = null;
    await adiantar(FILA);
    await esperarEstados(FILA, ['completed']);
    expect(b.enviador.enviados.map((email) => email.para)).toEqual([para]);
  }, 60_000);

  it('o job falha → o pg-boss refaz, e quem já foi pedido não recebe de novo', async () => {
    const e = await elenco([[['ana', 'bia']]]);
    await pendenteDe(e);
    const b = await ligar(e);
    const enfileirar = b.agendador.enfileirar.bind(b.agendador);
    let pedidos = 0;
    vi.spyOn(b.agendador, 'enfileirar').mockImplementation(async (pedido) => {
      pedidos += pedido.fila === FILA ? 1 : 0;
      if (pedidos === 2) throw new Error('teste');
      await enfileirar(pedido);
    });
    await disparar(b, 'primeira');
    await esperarEstados(JOB, ['retry']);
    await esperarEstados(FILA, ['completed']);
    await adiantar(JOB);
    await esperarEstados(JOB, ['completed']);
    await esperarEstados(FILA, ['completed', 'completed']);
    const esperados = [await emailDe(e.ana), await emailDe(e.bia)].sort();
    expect(b.enviador.enviados.map(({ para }) => para).sort()).toEqual(esperados);
  }, 60_000);
});

const PENDENTES = 200;
const LIMITE_MS = 15_000;

async function duracao(b: Bancada): Promise<number> {
  const inicio = performance.now();
  await b.job.executar();
  return performance.now() - inicio;
}

describe('Volume', () => {
  it('200 pendentes, 20 aprovadores: sem bloqueio, tudo travado e a repetição, cada job em segundos', async () => {
    const e = await elenco([['aprovador']]);
    await encherDeAprovadores({ ...e.caio, app: e.m.app, empresa: e.empresa }, 17);
    await variosPendentes(e.m, PENDENTES);
    const b = bancada();
    const tempos = [await duracao(b)];
    expect(b.pedidosDa(e.empresa)).toHaveLength(20);
    const [pedido] = b.pedidosDa(e.empresa);
    expect(numeroDo(await b.enviar(pedido?.dados))).toBe(PENDENTES);
    expect(await recebidasPor([e.eva.usuarioId])).toEqual([]);

    // Ninguém mais no papel: a conferência grava um aviso por título para cada administrador.
    await dono.query(
      `update organizacao_usuarios set papel = 'leitura' where organizacao_id = $1 and papel = 'aprovador'`,
      [e.empresa],
    );
    tempos.push(await duracao(b), await duracao(b));
    expect(await recebidasPor([e.eva.usuarioId])).toHaveLength(PENDENTES);
    expect(Math.max(...tempos), tempos.map(Math.round).join(' ')).toBeLessThan(LIMITE_MS);
  }, 180_000);
});
