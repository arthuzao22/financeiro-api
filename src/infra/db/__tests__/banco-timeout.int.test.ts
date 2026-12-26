// S0.9 · Banco.comSistema(op, { timeoutMs }): o lote do outbox não segura a transação para sempre.
// S6.5b2 · Banco.comTenant(ator, op, { retratoUnico }): o isolamento vale só na transação que o pede.
import { afterAll, describe, expect, it } from 'vitest';
import { Banco, type OpcoesDeTransacao, type Tx } from '../banco.js';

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

it('retratoUnico: REPEATABLE READ só nela; as outras, antes e depois, seguem em READ COMMITTED', async () => {
  const ator = {
    organizacaoId: '019b0000-0000-7000-8000-000000000001',
    usuarioId: '019b0000-0000-7000-8000-000000000002',
  };
  // Um pool de uma conexão: a mesma serve às três, e o nível não pode sobrar nela.
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.searchParams.set('max', '1');
  const deUma = new Banco(url.toString());
  const nivelCom = async (
    opcoes?: OpcoesDeTransacao,
  ): Promise<{ nivel: string; pid: number } | undefined> => {
    const ler = async (tx: Tx): Promise<{ nivel: string; pid: number }[]> =>
      tx.$queryRaw`select current_setting('transaction_isolation') as nivel, pg_backend_pid() as pid`;
    return (await deUma.comTenant(ator, ler, opcoes))[0];
  };
  try {
    const vistos = [
      await nivelCom(),
      await nivelCom({ retratoUnico: true }),
      await nivelCom({ timeoutMs: 3000 }),
    ];
    expect(vistos.map((visto) => visto?.nivel)).toEqual([
      'read committed',
      'repeatable read',
      'read committed',
    ]);
    expect(new Set(vistos.map((visto) => visto?.pid)).size).toBe(1);
  } finally {
    await deUma.encerrar();
  }
});
