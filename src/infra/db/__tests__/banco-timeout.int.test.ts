// S0.9 · Banco.comSistema(op, { timeoutMs }): o lote do outbox não segura a transação para sempre.
import { afterAll, describe, expect, it } from 'vitest';
import { Banco } from '../banco.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');

afterAll(async () => {
  await banco.encerrar();
});

describe('Banco: limite de duração da transação', () => {
  it('passado o timeoutMs, a transação é desfeita e a chamada rejeita', async () => {
    const lenta = banco.comSistema(async (tx) => tx.$executeRaw`select pg_sleep(1.5)`, { timeoutMs: 300 });

    await expect(lenta).rejects.toThrow(/transaction|timeout|expired|closed/i);
  });

  it('dentro do timeoutMs, conclui normalmente e ainda em contexto de sistema', async () => {
    const linhas = await banco.comSistema(
      async (tx) =>
        tx.$queryRaw<{ sistema: boolean }[]>`select pg_sleep(0.1)::text as dormiu, app_sistema() as sistema`,
      { timeoutMs: 3000 },
    );

    expect(linhas[0]?.sistema).toBe(true);
  });

  it('sem opções, vale o padrão do Prisma (5 s): 1 s passa', async () => {
    await expect(banco.comSistema(async (tx) => tx.$executeRaw`select pg_sleep(1)`)).resolves.toBeDefined();
  });

  it('a conexão continua utilizável depois de um timeout', async () => {
    await expect(
      banco.comSistema(async (tx) => tx.$executeRaw`select pg_sleep(1.5)`, { timeoutMs: 200 }),
    ).rejects.toThrow();

    await expect(banco.verificarConexao()).resolves.toBe(true);
  });
});
