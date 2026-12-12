// S0.9 · IdempotenciaRepository (docs/04 P04): reserva, conclusão, expiração e corrida no Postgres real.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { Banco } from '../../db/banco.js';
import type { PedidoIdempotente } from '../armazem-de-idempotencia.js';
import { IdempotenciaRepository } from '../idempotencia.repository.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');
/** Dono do schema (ignora o RLS): só para preparar e conferir linhas. */
const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });
const repositorio = new IdempotenciaRepository(banco);

afterAll(async () => {
  await banco.encerrar();
  await dono.end();
});

function novoPedido(extra: Partial<PedidoIdempotente> = {}): PedidoIdempotente {
  return {
    usuarioId: randomUUID(),
    chave: `chave-${randomUUID()}`,
    metodoRota: `POST /api/v1/titulos org=${randomUUID()}`,
    hashCorpo: 'hash-a',
    ...extra,
  };
}

interface LinhaGuardada {
  status_http: number | null;
  resposta: unknown;
  hash_corpo: string;
  vencida: boolean;
}

async function linhaDe(pedido: PedidoIdempotente): Promise<LinhaGuardada | undefined> {
  const { rows } = await dono.query<LinhaGuardada>(
    `select status_http, resposta, hash_corpo, expira_em < now() as vencida
       from idempotencia where usuario_id = $1 and chave = $2`,
    [pedido.usuarioId, pedido.chave],
  );
  return rows[0];
}

describe('IdempotenciaRepository.reservar', () => {
  it('primeira vez → nova, com a linha reservada (sem status) e validade futura (48 h)', async () => {
    const pedido = novoPedido();

    await expect(repositorio.reservar(pedido)).resolves.toEqual({ tipo: 'nova' });

    expect(await linhaDe(pedido)).toEqual({
      status_http: null,
      resposta: null,
      hash_corpo: 'hash-a',
      vencida: false,
    });
    const { rows } = await dono.query<{ horas: number }>(
      `select round(extract(epoch from expira_em - criado_em) / 3600)::int as horas
         from idempotencia where usuario_id = $1 and chave = $2`,
      [pedido.usuarioId, pedido.chave],
    );
    expect(rows[0]?.horas).toBe(48);
  });

  it('mesma requisição ainda sem resposta → em_andamento', async () => {
    const pedido = novoPedido();
    await repositorio.reservar(pedido);

    await expect(repositorio.reservar(pedido)).resolves.toEqual({ tipo: 'em_andamento' });
  });

  it('mesma requisição já concluída → repetida, com status e resposta guardados', async () => {
    const pedido = novoPedido();
    await repositorio.reservar(pedido);
    const resposta = { dados: { id: 'abc', valor: '10.00', itens: [1, 'dois', null] } };
    await repositorio.concluir(pedido, { statusHttp: 201, resposta });

    await expect(repositorio.reservar(pedido)).resolves.toEqual({
      tipo: 'repetida',
      statusHttp: 201,
      resposta,
    });
  });

  it('corpo diferente → conflito (mesmo depois de concluída)', async () => {
    const pedido = novoPedido();
    await repositorio.reservar(pedido);

    await expect(repositorio.reservar({ ...pedido, hashCorpo: 'hash-b' })).resolves.toEqual({
      tipo: 'conflito',
    });
    await repositorio.concluir(pedido, { statusHttp: 201, resposta: { dados: {} } });
    await expect(repositorio.reservar({ ...pedido, hashCorpo: 'hash-b' })).resolves.toEqual({
      tipo: 'conflito',
    });
  });

  it('outra rota ou outra empresa (metodo_rota diferente) → conflito, nunca a resposta guardada', async () => {
    const pedido = novoPedido();
    await repositorio.reservar(pedido);
    await repositorio.concluir(pedido, { statusHttp: 201, resposta: { dados: { segredo: 'da empresa A' } } });

    const outraEmpresa = { ...pedido, metodoRota: `POST /api/v1/titulos org=${randomUUID()}` };
    const outraRota = { ...pedido, metodoRota: pedido.metodoRota.replace('titulos', 'pessoas') };

    await expect(repositorio.reservar(outraEmpresa)).resolves.toEqual({ tipo: 'conflito' });
    await expect(repositorio.reservar(outraRota)).resolves.toEqual({ tipo: 'conflito' });
  });

  it('a mesma chave de outro usuário é uma reserva independente', async () => {
    const pedido = novoPedido();
    await repositorio.reservar(pedido);

    await expect(repositorio.reservar({ ...pedido, usuarioId: randomUUID() })).resolves.toEqual({
      tipo: 'nova',
    });
  });

  it('chave vencida é reaproveitada: nova, mesmo com outro corpo, e a resposta antiga some', async () => {
    const pedido = novoPedido();
    await dono.query(
      `insert into idempotencia (usuario_id, chave, metodo_rota, hash_corpo, status_http, resposta, expira_em)
       values ($1, $2, $3, 'hash-antigo', 201, '{"dados":{"antigo":true}}', now() - interval '1 minute')`,
      [pedido.usuarioId, pedido.chave, pedido.metodoRota],
    );

    await expect(repositorio.reservar(pedido)).resolves.toEqual({ tipo: 'nova' });
    expect(await linhaDe(pedido)).toEqual({
      status_http: null,
      resposta: null,
      hash_corpo: 'hash-a',
      vencida: false,
    });
  });

  it('corrida: duas reservas simultâneas da mesma chave → só uma nova, a outra em_andamento', async () => {
    const pedido = novoPedido();

    const reservas = await Promise.all([repositorio.reservar(pedido), repositorio.reservar(pedido)]);

    expect(reservas.map((r) => r.tipo).sort()).toEqual(['em_andamento', 'nova']);
  });

  it('corrida com corpos diferentes → só uma nova, a outra conflito', async () => {
    const pedido = novoPedido();

    const reservas = await Promise.all([
      repositorio.reservar(pedido),
      repositorio.reservar({ ...pedido, hashCorpo: 'hash-b' }),
    ]);

    expect(reservas.map((r) => r.tipo).sort()).toEqual(['conflito', 'nova']);
  });
});

describe('IdempotenciaRepository.concluir', () => {
  it('guarda status e resposta (JSON) na linha reservada', async () => {
    const pedido = novoPedido();
    await repositorio.reservar(pedido);

    await repositorio.concluir(pedido, { statusHttp: 422, resposta: { erro: { codigo: 'regra' } } });

    expect(await linhaDe(pedido)).toMatchObject({
      status_http: 422,
      resposta: { erro: { codigo: 'regra' } },
    });
  });

  it.each([500, 502, 503])(
    'resposta %i libera a chave: a linha some e a próxima reserva é nova',
    async (status) => {
      const pedido = novoPedido();
      await repositorio.reservar(pedido);

      await repositorio.concluir(pedido, {
        statusHttp: status,
        resposta: { erro: { codigo: 'erro_interno' } },
      });

      expect(await linhaDe(pedido)).toBeUndefined();
      await expect(repositorio.reservar(pedido)).resolves.toEqual({ tipo: 'nova' });
    },
  );

  it('resposta 499 (abaixo de 500) ainda é guardada', async () => {
    const pedido = novoPedido();
    await repositorio.reservar(pedido);

    await repositorio.concluir(pedido, { statusHttp: 499, resposta: { erro: { codigo: 'x' } } });

    expect(await linhaDe(pedido)).toMatchObject({ status_http: 499 });
  });

  it('resposta que não é objeto JSON é recusada e a reserva fica em andamento', async () => {
    const pedido = novoPedido();
    await repositorio.reservar(pedido);

    await expect(repositorio.concluir(pedido, { statusHttp: 201, resposta: ['lista'] })).rejects.toThrow();
    await expect(repositorio.reservar(pedido)).resolves.toEqual({ tipo: 'em_andamento' });
  });

  it('Date e undefined são normalizados como no JSON da resposta (string ISO; campo omitido)', async () => {
    const pedido = novoPedido();
    await repositorio.reservar(pedido);

    await repositorio.concluir(pedido, {
      statusHttp: 200,
      resposta: { dados: { em: new Date('2026-12-12T10:00:00.000Z'), sumido: undefined } },
    });

    expect((await linhaDe(pedido))?.resposta).toEqual({ dados: { em: '2026-12-12T10:00:00.000Z' } });
  });
});
