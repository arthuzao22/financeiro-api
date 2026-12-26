// S6.10 (QA) · o job `saldos.conferir` no pg-boss real: agenda, disparo, nova tentativa e disparos simultâneos, com a
// falha de uma empresa vinda do banco (D86). O schema `pgboss` é apagado antes, como em lembretes-na-fila. Os valores
// forçados são marcados (7 e 3 repetidos) para procurar por eles em tudo o que sai do job.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { montarConferenciaDeSaldos } from '../../../composicao/conferencia-de-saldos.js';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  classificado,
  criarEmpresaDoLivro,
  type EmpresaDoLivro,
  lancar,
} from '../../../infra/db/__tests__/cenario-do-livro.js';
import { AgendadorDeJobs } from '../../../infra/jobs/agendador-de-jobs.js';
import type { Job } from '../../../infra/jobs/job.js';
import { criarLogger } from '../../../infra/logger.js';
import { RastreadorEmMemoria } from '../../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { criarAdmin, encerrarDono } from '../../plataforma/__tests__/cenario-de-plataforma.js';

const JOB = 'saldos.conferir';
/** O pg-boss busca a cada 2 s. */
const ESPERA = { timeout: 25_000, interval: 100 };
/** Quarta-feira, às 03h de Brasília. */
const QUARTA = new Date('2026-12-23T06:00:00Z');

/** Livro em -3.333,33; saldo forçado em 777.777,77; a diferença, então, é 781.111,10. */
const LANCADO = '3333.33';
const FORCADO = '777777.77';
const VALORES = /3333[.,]33|777777|777\.777|781111|781\.111/;

interface Conferencia {
  readonly job: Job;
  readonly rastreador: RastreadorEmMemoria;
  readonly log: string[];
}

function conferencia(): Conferencia {
  const rastreador = new RastreadorEmMemoria();
  const log: string[] = [];
  const logger = criarLogger('info', { write: (linha) => void log.push(linha) });
  const job = montarConferenciaDeSaldos({ banco, logger, rastreador }, { agora: () => QUARTA });
  return { job, rastreador, log };
}

const ligados: AgendadorDeJobs[] = [];

interface NaFila extends Conferencia {
  readonly agendador: AgendadorDeJobs;
}

async function ligar(): Promise<NaFila> {
  const c = conferencia();
  const logger = criarLogger('info', { write: (linha) => void c.log.push(linha) });
  const agendador = new AgendadorDeJobs(process.env.TEST_DATABASE_URL_MIGRACAO ?? '', logger, c.rastreador);
  ligados.push(agendador);
  await agendador.iniciar([c.job]);
  return { ...c, agendador };
}

/** Adianta o job, como se fossem 03h; `vez` distingue os disparos. */
const disparar = async ({ agendador }: NaFila, vez: string): Promise<void> =>
  agendador.enfileirar({ fila: JOB, dados: {}, chaveUnica: vez });

interface NoPgBoss {
  readonly state: string;
  readonly limite: number;
  readonly espera: number;
  readonly output: unknown;
}

async function naFila(): Promise<NoPgBoss[]> {
  const { rows } = await dono.query<NoPgBoss>(
    `select state::text, retry_limit as limite, retry_delay as espera, output
       from pgboss.job where name = $1 order by created_on`,
    [JOB],
  );
  return rows;
}

const esperarEstados = async (...estados: string[]): Promise<void> =>
  vi.waitFor(async () => {
    expect((await naFila()).map(({ state }) => state)).toEqual(estados);
  }, ESPERA);

/** Vence a espera da nova tentativa, sem aguardar os minutos dela. */
const adiantar = async (): Promise<unknown> =>
  dono.query(`update pgboss.job set start_after = now() where name = $1 and state = 'retry'`, [JOB]);

async function forcarSaldo({ contaId }: EmpresaDoLivro): Promise<void> {
  await comoDonoEmTransacao(async (c) => {
    await c.query(`set local session_replication_role = 'replica'`);
    await c.query('update contas_financeiras set saldo_atual = $2 where id = $1', [contaId, FORCADO]);
  });
}

async function divergente(): Promise<EmpresaDoLivro> {
  const empresa = await criarEmpresaDoLivro();
  await lancar(empresa, classificado({ valor: LANCADO }));
  await forcarSaldo(empresa);
  return empresa;
}

/** Os avisos sobre a empresa que o admin recebeu, inteiros. */
async function avisosDe(adminId: string, { organizacaoId }: EmpresaDoLivro): Promise<unknown[]> {
  const { rows } = await dono.query<{ aviso: unknown }>(
    `select to_jsonb(n) as aviso from notificacoes n
      where usuario_id = $1 and tipo = 'saldo_divergente' and dados ->> 'organizacaoId' = $2`,
    [adminId, organizacaoId],
  );
  return rows.map(({ aviso }) => aviso);
}

const alertasDa = ({ rastreador }: Conferencia, { organizacaoId }: EmpresaDoLivro): object[] =>
  rastreador.alertas.filter(({ contexto }) => contexto.organizacaoId === organizacaoId);

/** Os erros com a mensagem e a pilha: o JSON de um `Error` sai vazio. */
const errosDe = ({ rastreador }: Conferencia): unknown[] =>
  rastreador.erros.map(({ erro, contexto }) => [
    erro instanceof Error ? `${erro.message} ${String(erro.stack)}` : erro,
    contexto,
  ]);

/** Um gatilho do teste derruba o aviso desta empresa, como falharia o banco. */
async function derrubarAviso({ organizacaoId }: EmpresaDoLivro): Promise<void> {
  await dono.query(`
    create function teste_falha_no_aviso() returns trigger language plpgsql as
      $f$ begin raise exception 'falha do teste'; end $f$;
    create trigger zz_teste_falha before insert on notificacoes for each row
      when (new.dados ->> 'organizacaoId' = '${organizacaoId}') execute function teste_falha_no_aviso()`);
}

const consertarAviso = async (): Promise<unknown> =>
  dono.query(`drop trigger if exists zz_teste_falha on notificacoes;
              drop function if exists teste_falha_no_aviso()`);

beforeEach(async () => {
  await dono.query('drop schema if exists pgboss cascade');
});
afterEach(async () => {
  for (const agendador of ligados.splice(0)) await agendador.parar();
  await consertarAviso();
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarDono();
  await encerrarPools();
});

describe('pg-boss real', () => {
  it('às 03h de Brasília; a divergência não é falha, e o segundo disparo não repete o aviso', async () => {
    const admin = await criarAdmin();
    const empresa = await divergente();
    const b = await ligar();
    const { rows } = await dono.query('select name, cron, timezone from pgboss.schedule');
    expect(rows).toEqual([{ name: JOB, cron: '0 3 * * *', timezone: 'America/Sao_Paulo' }]);

    await disparar(b, 'primeira');
    await esperarEstados('completed');
    await disparar(b, 'segunda');
    await esperarEstados('completed', 'completed');
    const avisos = await avisosDe(admin.id, empresa);
    expect(avisos).toHaveLength(1);
    expect(alertasDa(b, empresa)).toHaveLength(1);
    expect(b.rastreador.erros).toEqual([]);
    expect(b.log.join('')).toContain(empresa.contaId);
    expect(JSON.stringify([b.log, b.rastreador.alertas, avisos, await naFila()])).not.toMatch(VALORES);
  }, 60_000);

  it('o banco recusa o aviso de uma empresa: as outras avisam, o job volta e a nova tentativa só faz o que faltou', async () => {
    const admin = await criarAdmin();
    const [antes, falha, depois] = [await divergente(), await divergente(), await divergente()];
    await derrubarAviso(falha);
    const b = await ligar();
    await disparar(b, 'primeira');
    await esperarEstados('retry');

    const [linha] = await naFila();
    expect(linha).toMatchObject({ limite: 2, espera: 300 });
    const quantos = async (): Promise<number[][]> => {
      const contagens: number[][] = [];
      for (const empresa of [antes, falha, depois]) {
        contagens.push([(await avisosDe(admin.id, empresa)).length, alertasDa(b, empresa).length]);
      }
      return contagens;
    };
    expect(await quantos()).toEqual([
      [1, 1],
      [0, 0],
      [1, 1],
    ]);
    expect(b.rastreador.erros.map(({ contexto }) => contexto)).toEqual([
      { job: JOB, organizacaoId: falha.organizacaoId },
      { job: JOB },
    ]);
    const saiu = JSON.stringify([b.log, errosDe(b), b.rastreador.alertas, linha]);
    expect(saiu).toContain(falha.organizacaoId);
    expect(saiu).not.toMatch(VALORES);

    await consertarAviso();
    await adiantar();
    await esperarEstados('completed');
    expect(await quantos()).toEqual([
      [1, 1],
      [1, 1],
      [1, 1],
    ]);
  }, 60_000);

  it('dois workers e dois disparos → um aviso e um alerta', async () => {
    const admin = await criarAdmin();
    const empresa = await divergente();
    const [um, dois] = [await ligar(), await ligar()];
    await Promise.all([disparar(um, 'primeira'), disparar(dois, 'segunda')]);
    await esperarEstados('completed', 'completed');
    expect(await avisosDe(admin.id, empresa)).toHaveLength(1);
    expect([...alertasDa(um, empresa), ...alertasDa(dois, empresa)]).toHaveLength(1);
  }, 60_000);
});

it('duas execuções dentro da mesma janela: a segunda espera a primeira gravar e não repete', async () => {
  const [ana, bia] = [await criarAdmin(), await criarAdmin()];
  const empresa = await divergente();
  const rodadas = [conferencia(), conferencia(), conferencia(), conferencia()];
  // A trava segura a primeira a gravar; todas já leram a divergência quando ela solta.
  const conexao = await dono.connect();
  try {
    await conexao.query('begin');
    await conexao.query('lock table notificacoes in share row exclusive mode');
    const todas = Promise.all(rodadas.map(async ({ job }) => job.executar()));
    await vi.waitFor(async () => {
      const { rows } = await dono.query<{ parados: number }>(
        `select count(*)::int as parados from pg_locks l join pg_database d on d.oid = l.database
          where not l.granted and d.datname = current_database()`,
      );
      expect(rows[0]?.parados).toBe(rodadas.length);
    }, ESPERA);
    await conexao.query('commit');
    await todas;
  } finally {
    conexao.release(true);
  }
  for (const { id } of [ana, bia]) expect(await avisosDe(id, empresa)).toHaveLength(1);
  expect(rodadas.flatMap((rodada) => alertasDa(rodada, empresa))).toHaveLength(1);
});
