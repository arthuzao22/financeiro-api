// S7.3b · a leitura do extrato no pg-boss real: acabadas as tentativas, a importação vai para falhou e libera a
// conta, mesmo que marcar a falha também falhe. O schema `pgboss` é apagado antes, como em lembretes-na-fila.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { statusDe } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { AgendadorDeJobs } from '../../../infra/jobs/agendador-de-jobs.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  auditoriasDe,
  type Cena,
  criarOk,
  descartarNoBanco,
  encerrarBancadas,
  enviar,
  novaBancada,
  novaCena,
  ofx,
  previa,
} from './apoio-das-importacoes.js';

const FILA = 'extratos.processar';
const ENCERRAR = 'extratos.encerrar';
/** O pg-boss busca a cada 2 s. */
const ESPERA = { timeout: 25_000, interval: 100 };
const TARIFA = ofx([{ valor: -1_290n }]);

const ligados: AgendadorDeJobs[] = [];

interface NaFila extends Cena {
  readonly importacaoId: string;
}

/** O storage fora do ar e o job da importação na fila, com o worker ligado. */
async function comStorageFora(): Promise<NaFila> {
  const cena = await novaCena(novaBancada());
  const { id: importacaoId } = await criarOk(cena, { arquivoId: await enviar(cena, TARIFA) });
  cena.armazenamento.simularQueda();
  const { logger, rastreador } = cena.container;
  const agendador = new AgendadorDeJobs(process.env.TEST_DATABASE_URL_MIGRACAO ?? '', logger, rastreador);
  ligados.push(agendador);
  await agendador.iniciar([], [cena.tarefa]);
  const { organizacaoId, usuarioId } = cena;
  const dados = { importacaoId, organizacaoId, usuarioId };
  await agendador.enfileirar({ fila: FILA, dados, chaveUnica: 'outbox:1' });
  return { ...cena, importacaoId };
}

async function esperarNaFila(nome: string, estado: string): Promise<void> {
  await vi.waitFor(async () => {
    const { rows } = await dono.query('select state::text from pgboss.job where name = $1', [nome]);
    expect(rows).toEqual([{ state: estado }]);
  }, ESPERA);
}

/** Vence a espera da retentativa; a próxima é a última. */
async function irParaAUltima(): Promise<void> {
  await esperarNaFila(FILA, 'retry');
  await dono.query(
    `update pgboss.job set start_after = now(), retry_count = retry_limit - 1 where name = $1`,
    [FILA],
  );
}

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

describe('tentativas esgotadas', () => {
  it('antes da última continua processando; depois, falhou, e a conta aceita outra importação', async () => {
    const cena = await comStorageFora();
    await esperarNaFila(FILA, 'retry');
    expect(await statusDe(cena.importacaoId)).toBe('processando');
    await irParaAUltima();
    await esperarNaFila(ENCERRAR, 'completed');
    const { dados } = await previa(cena, cena.importacaoId);
    expect(dados).toMatchObject({
      status: 'falhou',
      falha: { codigo: 'leitura_indisponivel', erros: [] },
      acoesPermitidas: [],
    });
    expect(await auditoriasDe(cena.importacaoId)).toHaveLength(1);
    const outra = await criarOk(cena, { arquivoId: await enviar(cena, TARIFA) });
    expect(outra.status).toBe('processando');
  }, 60_000);

  it('marcar a falha também falha: é refeito até conseguir', async () => {
    const cena = await comStorageFora();
    await dono.query(
      `alter table importacoes_extrato add constraint teste_falhou_ck
         check (status <> 'falhou' or organizacao_id <> '${cena.organizacaoId}')`,
    );
    try {
      await irParaAUltima();
      await esperarNaFila(ENCERRAR, 'retry');
      expect(await statusDe(cena.importacaoId)).toBe('processando');
    } finally {
      await dono.query('alter table importacoes_extrato drop constraint teste_falhou_ck');
    }
    await dono.query('update pgboss.job set start_after = now() where name = $1', [ENCERRAR]);
    await esperarNaFila(ENCERRAR, 'completed');
    expect(await statusDe(cena.importacaoId)).toBe('falhou');
  }, 60_000);

  it('a que já saiu de processando fica como está', async () => {
    const cena = await comStorageFora();
    await esperarNaFila(FILA, 'retry');
    const { importacaoId, organizacaoId, usuarioId } = cena;
    await descartarNoBanco(importacaoId);
    expect(cena.tarefa.aoEsgotar?.fila).toBe(ENCERRAR);
    await cena.tarefa.aoEsgotar?.executar({ importacaoId, organizacaoId, usuarioId });
    expect(await statusDe(importacaoId)).toBe('descartada');
  }, 60_000);
});
