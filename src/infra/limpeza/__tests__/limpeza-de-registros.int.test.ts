// S0.9 · LimpezaDeRegistrosService: apaga só outbox processado há mais de 30 dias e idempotência vencida.
// A limpeza é global (tabelas divididas com outros arquivos): os testes só conferem os próprios ids.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { Banco } from '../../db/banco.js';
import { LimpezaDeRegistrosService } from '../limpeza-de-registros.service.js';
import { RegistrosVencidosRepository, TAMANHO_DO_LOTE } from '../registros-vencidos.repository.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');
const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });
const limpeza = new LimpezaDeRegistrosService(banco, new RegistrosVencidosRepository());

afterAll(async () => {
  await banco.encerrar();
  await dono.end();
});

const AGORA = new Date();
const UM_DIA_MS = 86_400_000;
const diasAntes = (dias: number): Date => new Date(AGORA.getTime() - dias * UM_DIA_MS);

async function outbox(processadoEm: Date | null, criadoEm = AGORA, tentativas = 0): Promise<string> {
  const { rows } = await dono.query<{ id: string }>(
    `insert into eventos_outbox (organizacao_id, tipo, agregado_tipo, agregado_id, payload, processado_em, criado_em, tentativas)
     values ($1, 'teste.limpeza', 'teste', $2, '{}'::jsonb, $3, $4, $5) returning id::text as id`,
    [randomUUID(), randomUUID(), processadoEm, criadoEm, tentativas],
  );
  return rows[0]?.id ?? '';
}

async function idempotencia(expiraEm: Date): Promise<{ usuarioId: string; chave: string }> {
  const chave = { usuarioId: randomUUID(), chave: randomUUID() };
  await dono.query(
    `insert into idempotencia (usuario_id, chave, metodo_rota, hash_corpo, expira_em) values ($1, $2, 'POST /t', 'h', $3)`,
    [chave.usuarioId, chave.chave, expiraEm],
  );
  return chave;
}

async function outboxExiste(id: string): Promise<boolean> {
  const { rows } = await dono.query('select 1 from eventos_outbox where id = $1', [id]);
  return rows.length === 1;
}

async function idempotenciaExiste(chave: { usuarioId: string; chave: string }): Promise<boolean> {
  const { rows } = await dono.query('select 1 from idempotencia where usuario_id = $1 and chave = $2', [
    chave.usuarioId,
    chave.chave,
  ]);
  return rows.length === 1;
}

describe('LimpezaDeRegistrosService.executar', () => {
  it('apaga o processado há mais de 30 dias e a chave vencida; preserva o resto', async () => {
    const processadoAntigo = await outbox(diasAntes(31));
    const processadoRecente = await outbox(diasAntes(29));
    const pendenteAntigo = await outbox(null, diasAntes(90));
    const desistidoAntigo = await outbox(null, diasAntes(90), 10);
    const vencida = await idempotencia(diasAntes(1));
    const valida = await idempotencia(new Date(AGORA.getTime() + UM_DIA_MS));

    const resumo = await limpeza.executar(AGORA);

    expect(await outboxExiste(processadoAntigo)).toBe(false);
    expect(await outboxExiste(processadoRecente)).toBe(true);
    expect(await outboxExiste(pendenteAntigo)).toBe(true);
    expect(await outboxExiste(desistidoAntigo)).toBe(true);
    expect(await idempotenciaExiste(vencida)).toBe(false);
    expect(await idempotenciaExiste(valida)).toBe(true);
    expect(resumo.eventosOutbox).toBeGreaterThanOrEqual(1);
    expect(resumo.idempotencia).toBeGreaterThanOrEqual(1);
  });

  it('usa o "agora" recebido, não o relógio: com agora 2 dias depois, o de 29 dias também sai', async () => {
    const processado29 = await outbox(diasAntes(29));
    const chaveDeAmanha = await idempotencia(new Date(AGORA.getTime() + UM_DIA_MS));

    await limpeza.executar(new Date(AGORA.getTime() + 2 * UM_DIA_MS));

    expect(await outboxExiste(processado29)).toBe(false);
    expect(await idempotenciaExiste(chaveDeAmanha)).toBe(false);
  });

  it('repete os lotes até a tabela ficar em dia (mais que um lote de processados antigos)', async () => {
    const total = TAMANHO_DO_LOTE + 1;
    await dono.query(
      `insert into eventos_outbox (organizacao_id, tipo, agregado_tipo, agregado_id, payload, processado_em)
       select gen_random_uuid(), 'teste.limpeza.massa', 'teste', gen_random_uuid(), '{}'::jsonb, $1
         from generate_series(1, $2)`,
      [diasAntes(40), total],
    );

    const resumo = await limpeza.executar(AGORA);

    expect(resumo.eventosOutbox).toBeGreaterThanOrEqual(total);
    const { rows } = await dono.query<{ n: number }>(
      `select count(*)::int as n from eventos_outbox where tipo = 'teste.limpeza.massa'`,
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('tabelas em dia → resumo zerado na segunda execução seguida', async () => {
    await limpeza.executar(AGORA);
    await expect(limpeza.executar(AGORA)).resolves.toEqual({ eventosOutbox: 0, idempotencia: 0 });
  });
});
