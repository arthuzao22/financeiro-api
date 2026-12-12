// S0.9 · DespachanteDoOutbox com o OutboxRepository no Postgres: entrega, falha resumida e desistência.
// Antes de cada teste os pendentes de outros testes são dados como processados (lote de 20).
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Banco } from '../../db/banco.js';
import { criarLogger } from '../../logger.js';
import { RastreadorEmMemoria } from '../../observabilidade/__tests__/rastreador-em-memoria.js';
import { DespachanteDoOutbox } from '../despachante-do-outbox.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../evento-do-outbox.js';
import { MAXIMO_DE_TENTATIVAS, OutboxRepository } from '../outbox.repository.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');
const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });

beforeEach(async () => {
  await dono.query('update eventos_outbox set processado_em = now() where processado_em is null');
});

afterAll(async () => {
  await banco.encerrar();
  await dono.end();
});

/** Falha sempre para os agregados marcados, com uma mensagem que nunca pode ir ao banco. */
class DestinoQueFalha implements DestinoDeEventos {
  readonly entregues: EventoDoOutbox[] = [];
  readonly quebrados = new Set<string>();

  async entregar(evento: EventoDoOutbox): Promise<void> {
    await Promise.resolve();
    if (this.quebrados.has(evento.agregadoId)) throw new TypeError('falhou com CPF 123.456.789-09');
    this.entregues.push(evento);
  }
}

async function eventoPendente(): Promise<{ id: string; agregadoId: string }> {
  const agregadoId = randomUUID();
  const { rows } = await dono.query<{ id: string }>(
    `insert into eventos_outbox (organizacao_id, tipo, agregado_tipo, agregado_id, payload)
     values ($1, 'teste.despacho', 'teste', $2, '{}'::jsonb) returning id::text as id`,
    [randomUUID(), agregadoId],
  );
  return { id: rows[0]?.id ?? '', agregadoId };
}

async function estado(id: string): Promise<Record<string, unknown> | undefined> {
  const { rows } = await dono.query<Record<string, unknown>>(
    'select processado_em is not null as processado, tentativas, ultimo_erro from eventos_outbox where id = $1',
    [id],
  );
  return rows[0];
}

function montar(): {
  despachante: DespachanteDoOutbox;
  destino: DestinoQueFalha;
  rastreador: RastreadorEmMemoria;
} {
  const destino = new DestinoQueFalha();
  const rastreador = new RastreadorEmMemoria();
  const despachante = new DespachanteDoOutbox({
    banco,
    outbox: new OutboxRepository(),
    destino,
    logger: criarLogger('silent'),
    rastreador,
  });
  return { despachante, destino, rastreador };
}

describe('DespachanteDoOutbox no Postgres', () => {
  it('entrega e marca processado; a falha grava só "TypeError" (sem a mensagem) e soma tentativa', async () => {
    const { despachante, destino } = montar();
    const ok = await eventoPendente();
    const quebra = await eventoPendente();
    destino.quebrados.add(quebra.agregadoId);

    await expect(despachante.publicarLote()).resolves.toEqual({ entregues: 1, falhas: 1 });

    expect(destino.entregues.map((evento) => evento.id.toString())).toEqual([ok.id]);
    expect(await estado(ok.id)).toEqual({ processado: true, tentativas: 0, ultimo_erro: null });
    expect(await estado(quebra.id)).toEqual({ processado: false, tentativas: 1, ultimo_erro: 'TypeError' });
  });

  it(`na ${String(MAXIMO_DE_TENTATIVAS)}ª falha alerta e o evento não é mais tentado`, async () => {
    const { despachante, destino, rastreador } = montar();
    const quebra = await eventoPendente();
    destino.quebrados.add(quebra.agregadoId);

    for (let rodada = 0; rodada < MAXIMO_DE_TENTATIVAS; rodada += 1) await despachante.publicarLote();

    expect(await estado(quebra.id)).toEqual({
      processado: false,
      tentativas: MAXIMO_DE_TENTATIVAS,
      ultimo_erro: 'TypeError',
    });
    expect(rastreador.alertas).toEqual([
      {
        mensagem: 'evento do outbox desistido',
        contexto: { eventoId: quebra.id, tipo: 'teste.despacho', codigo: null },
      },
    ]);
    await expect(despachante.publicarLote()).resolves.toEqual({ entregues: 0, falhas: 0 });
    expect(rastreador.alertas).toHaveLength(1);
  });
});
