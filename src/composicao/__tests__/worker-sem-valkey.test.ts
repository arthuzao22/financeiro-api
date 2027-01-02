import { afterAll, describe, expect, it, vi } from 'vitest';
import { Env } from '../../config/env.js';
import { montarBase, montarRedis } from '../base.js';
import { montarWorker } from '../worker.js';

// Conta quantos clientes do Valkey são criados, sem abrir socket nenhum.
const { clientes } = vi.hoisted(() => ({ clientes: { criados: 0 } }));
vi.mock('ioredis', () => ({
  Redis: vi.fn(function RedisFalso(this: Record<string, unknown>) {
    clientes.criados += 1;
    this.on = vi.fn();
    this.status = 'wait';
    this.disconnect = vi.fn();
  }),
}));

const env = Env.carregar({
  DATABASE_URL: 'postgres://x:y@localhost:5432/z',
  LOG_LEVEL: 'silent',
  COOKIE_SEGREDO: 'segredo-de-teste-com-mais-de-32-caracteres',
  REDIS_URL: 'redis://localhost:6399',
});

const bases: ReturnType<typeof montarBase>[] = [];
afterAll(async () => {
  await Promise.all(bases.map(async (base) => base.banco.encerrar()));
});

describe('worker sem Valkey (o container do worker não abre socket)', () => {
  it('montarBase não cria cliente do Valkey nem expõe redis, mesmo com REDIS_URL', () => {
    const antes = clientes.criados;
    const base = montarBase(env);
    bases.push(base);
    expect(base).not.toHaveProperty('redis');
    expect(clientes.criados).toBe(antes);
  });

  it('montarWorker a partir da Base também não cria cliente do Valkey', () => {
    const antes = clientes.criados;
    const base = montarBase(env);
    bases.push(base);
    const pecas = montarWorker(base);
    expect(pecas.varreduras.length).toBeGreaterThan(0);
    expect(pecas.jobs.map(({ nome, agenda }) => [nome, agenda])).toEqual([
      ['saldos.conferir', '0 3 * * *'],
      ['aprovacoes.lembrar', '0 8 * * *'],
      ['recorrencias.gerar', '0 5 * * *'],
    ]);
    expect(pecas.tarefas.map(({ fila }) => fila)).toEqual(
      expect.arrayContaining(['aprovacoes.enviar-lembrete', 'extratos.processar']),
    );
    const extratos = pecas.tarefas.find(({ fila }) => fila === 'extratos.processar');
    expect(extratos?.aoEsgotar?.fila).toBe('extratos.encerrar');
    expect(clientes.criados).toBe(antes);
  });

  it('montarRedis (só a API) cria o cliente com REDIS_URL e nenhum sem ela', () => {
    const antes = clientes.criados;
    expect(montarRedis(env, montarBaseSemBanco().logger)).not.toBeNull();
    expect(clientes.criados).toBe(antes + 1);
    const semUrl = Env.carregar({
      DATABASE_URL: 'postgres://x:y@localhost:5432/z',
      LOG_LEVEL: 'silent',
      COOKIE_SEGREDO: 'segredo-de-teste-com-mais-de-32-caracteres',
    });
    expect(montarRedis(semUrl, montarBaseSemBanco().logger)).toBeNull();
    expect(clientes.criados).toBe(antes + 1);
  });
});

function montarBaseSemBanco(): ReturnType<typeof montarBase> {
  const base = montarBase(env);
  bases.push(base);
  return base;
}
