// S0.9 · OutboxRepository (docs/04 P04): lote travado com SKIP LOCKED, processados e limite de tentativas.
// O outbox é global e o lote é curto (20): antes de cada teste, os pendentes que outros testes
// deixaram são dados como processados (pelo dono, sem RLS), para os eventos do teste caberem no lote.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Banco } from '../../db/banco.js';
import { MAXIMO_DE_TENTATIVAS, OutboxRepository, TAMANHO_DO_LOTE } from '../outbox.repository.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');
const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });
const repositorio = new OutboxRepository();

beforeEach(async () => {
  await dono.query('update eventos_outbox set processado_em = now() where processado_em is null');
});

afterAll(async () => {
  await banco.encerrar();
  await dono.end();
});

async function eventoPendente(tentativas = 0): Promise<bigint> {
  const { rows } = await dono.query<{ id: string }>(
    `insert into eventos_outbox (organizacao_id, tipo, agregado_tipo, agregado_id, payload, tentativas)
     values ($1, 'teste.outbox', 'teste', $2, '{"n":1}'::jsonb, $3) returning id::text as id`,
    [randomUUID(), randomUUID(), tentativas],
  );
  return BigInt(rows[0]?.id ?? '0');
}

async function estado(
  id: bigint,
): Promise<{ processado: boolean; tentativas: number; ultimo_erro: string | null }> {
  const { rows } = await dono.query<{ processado: boolean; tentativas: number; ultimo_erro: string | null }>(
    `select processado_em is not null as processado, tentativas, ultimo_erro from eventos_outbox where id = $1`,
    [id.toString()],
  );
  const [linha] = rows;
  if (linha === undefined) throw new Error(`evento ${id.toString()} não existe`);
  return linha;
}

const idsDe = (lote: readonly { id: bigint }[]): bigint[] => lote.map((evento) => evento.id);
const idsDoLote = async (): Promise<bigint[]> =>
  banco.comSistema(async (tx) => idsDe(await repositorio.reservarLote(tx)));

describe('OutboxRepository.reservarLote', () => {
  it('sob comSistema devolve os pendentes em ordem de id, com os campos do evento', async () => {
    const primeiro = await eventoPendente();
    const segundo = await eventoPendente();

    const lote = await banco.comSistema(async (tx) => repositorio.reservarLote(tx));
    const meus = lote.filter((evento) => evento.id === primeiro || evento.id === segundo);

    expect(meus.map((evento) => evento.id)).toEqual([primeiro, segundo]);
    expect(meus[0]).toMatchObject({ tipo: 'teste.outbox', agregadoTipo: 'teste', payload: { n: 1 } });
    const ids = lote.map((evento) => evento.id);
    expect(ids).toEqual([...ids].sort((a, b) => (a < b ? -1 : 1)));
  });

  it('sob comTenant (ou sem contexto) o lote vem vazio: só o sistema lê o outbox', async () => {
    await eventoPendente();
    const ator = { organizacaoId: randomUUID(), usuarioId: randomUUID() };

    await expect(banco.comTenant(ator, async (tx) => repositorio.reservarLote(tx))).resolves.toEqual([]);
    await expect(
      banco.comUsuario(ator.usuarioId, async (tx) => repositorio.reservarLote(tx)),
    ).resolves.toEqual([]);
  });

  it('SKIP LOCKED: com o lote travado por uma transação, a segunda (simultânea) não vê esses eventos', async () => {
    const id = await eventoPendente();

    const { primeira, segunda } = await banco.comSistema(async (tx) => {
      const lote = await repositorio.reservarLote(tx);
      return { primeira: idsDe(lote), segunda: await idsDoLote() };
    });

    expect(primeira).toContain(id);
    expect(segunda).not.toContain(id);
    // Depois do COMMIT (sem marcar), o evento volta a ficar disponível.
    expect(await idsDoLote()).toContain(id);
  });
});

describe('OutboxRepository.reservarLote: tamanho', () => {
  it(`devolve no máximo ${String(TAMANHO_DO_LOTE)} eventos, os mais antigos primeiro`, async () => {
    const ids: bigint[] = [];
    for (let i = 0; i < TAMANHO_DO_LOTE + 5; i += 1) ids.push(await eventoPendente());

    const lote = await idsDoLote();

    expect(TAMANHO_DO_LOTE).toBe(20);
    expect(lote).toEqual(ids.slice(0, TAMANHO_DO_LOTE));
  });
});

describe('OutboxRepository.marcarProcessados', () => {
  it('marca só os ids pedidos; o processado não volta no lote', async () => {
    const processado = await eventoPendente();
    const pendente = await eventoPendente();

    await banco.comSistema(async (tx) => repositorio.marcarProcessados(tx, [processado]));

    expect(await estado(processado)).toMatchObject({ processado: true });
    expect(await estado(pendente)).toMatchObject({ processado: false });
    const ids = await idsDoLote();
    expect(ids).not.toContain(processado);
    expect(ids).toContain(pendente);
  });

  it('lista vazia não faz nada', async () => {
    await expect(
      banco.comSistema(async (tx) => repositorio.marcarProcessados(tx, [])),
    ).resolves.toBeUndefined();
  });

  it('sob comTenant não marca nada (RLS: 0 linhas)', async () => {
    const id = await eventoPendente();
    const ator = { organizacaoId: randomUUID(), usuarioId: randomUUID() };

    await banco.comTenant(ator, async (tx) => repositorio.marcarProcessados(tx, [id]));

    expect(await estado(id)).toMatchObject({ processado: false });
  });
});

describe('OutboxRepository.desistir (S5.6a)', () => {
  it('leva ao máximo de tentativas com o motivo; o evento sai do lote', async () => {
    const id = await eventoPendente();
    await banco.comSistema(async (tx) => repositorio.desistir(tx, id, 'permanente:PayloadInvalido'));
    expect(await estado(id)).toEqual({
      processado: false,
      tentativas: MAXIMO_DE_TENTATIVAS,
      ultimo_erro: 'permanente:PayloadInvalido',
    });
    expect(await idsDoLote()).not.toContain(id);
  });

  it('sob comTenant não altera (RLS)', async () => {
    const id = await eventoPendente();
    const ator = { organizacaoId: randomUUID(), usuarioId: randomUUID() };
    await banco.comTenant(ator, async (tx) => repositorio.desistir(tx, id, 'x'));
    expect(await estado(id)).toMatchObject({ tentativas: 0, ultimo_erro: null });
  });
});

describe('OutboxRepository.registrarFalha', () => {
  it(`soma tentativas e guarda ultimo_erro; desistido só na ${String(MAXIMO_DE_TENTATIVAS)}ª, e aí sai do lote`, async () => {
    const id = await eventoPendente();
    const desistencias: boolean[] = [];

    for (let tentativa = 1; tentativa <= MAXIMO_DE_TENTATIVAS; tentativa += 1) {
      const { desistido } = await banco.comSistema(async (tx) =>
        repositorio.registrarFalha(tx, id, `falha ${String(tentativa)}`),
      );
      desistencias.push(desistido);
    }

    expect(desistencias).toEqual([...Array<boolean>(MAXIMO_DE_TENTATIVAS - 1).fill(false), true]);
    expect(await estado(id)).toEqual({
      processado: false,
      tentativas: MAXIMO_DE_TENTATIVAS,
      ultimo_erro: 'falha 10',
    });
    expect(await idsDoLote()).not.toContain(id);
  });

  it(`com ${String(MAXIMO_DE_TENTATIVAS - 1)} tentativas ainda entra no lote`, async () => {
    const id = await eventoPendente(MAXIMO_DE_TENTATIVAS - 1);

    expect(await idsDoLote()).toContain(id);
  });

  it('id inexistente → desistido false', async () => {
    await expect(banco.comSistema(async (tx) => repositorio.registrarFalha(tx, -1n, 'x'))).resolves.toEqual({
      desistido: false,
    });
  });

  it('sob comTenant não altera (RLS) e não desiste', async () => {
    const id = await eventoPendente();
    const ator = { organizacaoId: randomUUID(), usuarioId: randomUUID() };

    await expect(
      banco.comTenant(ator, async (tx) => repositorio.registrarFalha(tx, id, 'x')),
    ).resolves.toEqual({
      desistido: false,
    });
    expect(await estado(id)).toMatchObject({ tentativas: 0, ultimo_erro: null });
  });
});
