// S0.9 · OutboxPublisher (docs/04 P04): o evento nasce na transação da ação e só da própria empresa.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { Banco } from '../../db/banco.js';
import { OutboxPublisher, type EventoDeDominio } from '../outbox-publisher.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');
const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });
const publicador = new OutboxPublisher();

afterAll(async () => {
  await banco.encerrar();
  await dono.end();
});

function novoAtor(): { organizacaoId: string; usuarioId: string } {
  return { organizacaoId: randomUUID(), usuarioId: randomUUID() };
}

function evento(organizacaoId: string): EventoDeDominio {
  return {
    organizacaoId,
    tipo: 'titulo.cancelado',
    agregadoTipo: 'titulo',
    agregadoId: randomUUID(),
    payload: { status: 'cancelado', valor: '10.00' },
  };
}

async function linhasDo(agregadoId: string): Promise<Record<string, unknown>[]> {
  const { rows } = await dono.query<Record<string, unknown>>(
    `select organizacao_id, tipo, agregado_tipo, payload, processado_em, tentativas, ultimo_erro
       from eventos_outbox where agregado_id = $1`,
    [agregadoId],
  );
  return rows;
}

describe('OutboxPublisher.publicar', () => {
  it('sob comTenant grava o evento pendente da própria empresa', async () => {
    const ator = novoAtor();
    const dados = evento(ator.organizacaoId);

    await banco.comTenant(ator, async (tx) => publicador.publicar(tx, dados));

    expect(await linhasDo(dados.agregadoId)).toEqual([
      {
        organizacao_id: ator.organizacaoId,
        tipo: 'titulo.cancelado',
        agregado_tipo: 'titulo',
        payload: { status: 'cancelado', valor: '10.00' },
        processado_em: null,
        tentativas: 0,
        ultimo_erro: null,
      },
    ]);
  });

  it('desfaz junto com a transação da ação: o evento nunca existiu', async () => {
    const ator = novoAtor();
    const dados = evento(ator.organizacaoId);
    const sentinela = new Error('ação falhou');

    const acao = banco.comTenant(ator, async (tx) => {
      await publicador.publicar(tx, dados);
      throw sentinela;
    });

    await expect(acao).rejects.toBe(sentinela);
    expect(await linhasDo(dados.agregadoId)).toEqual([]);
  });

  it('recusa evento de outra empresa (RLS)', async () => {
    const ator = novoAtor();
    const dados = evento(randomUUID());

    await expect(banco.comTenant(ator, async (tx) => publicador.publicar(tx, dados))).rejects.toThrow(
      /row-level security/i,
    );
    expect(await linhasDo(dados.agregadoId)).toEqual([]);
  });

  it('recusa em leitura consolidada (somenteLeitura), mesmo na própria empresa', async () => {
    const ator = novoAtor();
    const dados = evento(ator.organizacaoId);
    const contexto = { ...ator, sistema: false, grupoId: randomUUID(), somenteLeitura: true };

    await expect(banco.comContexto(contexto, async (tx) => publicador.publicar(tx, dados))).rejects.toThrow(
      /row-level security/i,
    );
    expect(await linhasDo(dados.agregadoId)).toEqual([]);
  });
});
