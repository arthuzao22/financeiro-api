// S2.5 · migration 05 organizacoes_documento_parcial (D38): o documento é único só entre as
// empresas não rejeitadas. A rejeitada continua terminal, mas não reserva o documento.
import { randomInt, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';

/** Dono do schema: ignora o RLS (sem FORCE). Só para preparar linhas e provar o índice. */
const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });

afterAll(async () => {
  await dono.end();
});

/** CNPJ de teste no formato do CHECK (o dígito verificador é conferido na aplicação). */
function novoDocumento(): string {
  return Array.from({ length: 14 }, () => randomInt(10).toString()).join('');
}

async function inserir(documento: string, status: string): Promise<unknown> {
  return dono.query(
    `insert into organizacoes (id, razao_social, nome_fantasia, documento, status, origem_cadastro)
     values ($1, 'E Ltda', 'E', $2, $3, 'plataforma')`,
    [randomUUID(), documento, status],
  );
}

describe('organizacoes_documento_uk parcial (D38)', () => {
  it.each([
    ['pendente', 'pendente'],
    ['pendente', 'ativa'],
    ['ativa', 'ativa'],
  ])('%s e %s com o mesmo documento → 23505', async (primeiro, segundo) => {
    const documento = novoDocumento();
    await inserir(documento, primeiro);
    await expect(inserir(documento, segundo)).rejects.toMatchObject({
      code: '23505',
      constraint: 'organizacoes_documento_uk',
    });
  });

  it('uma rejeitada e uma nova com o mesmo documento → aceito', async () => {
    const documento = novoDocumento();
    await inserir(documento, 'rejeitada');
    await expect(inserir(documento, 'pendente')).resolves.toBeDefined();
    // A não rejeitada volta a reservar o documento.
    await expect(inserir(documento, 'ativa')).rejects.toMatchObject({ code: '23505' });
  });

  it('duas rejeitadas com o mesmo documento → aceito', async () => {
    const documento = novoDocumento();
    await inserir(documento, 'rejeitada');
    await expect(inserir(documento, 'rejeitada')).resolves.toBeDefined();
  });

  it('ON CONFLICT precisa do predicado do índice parcial (sem ele → 42P10)', async () => {
    const documento = novoDocumento();
    await inserir(documento, 'ativa');
    const comConflito = async (alvo: string): Promise<pg.QueryResult> =>
      dono.query(
        `insert into organizacoes (id, razao_social, nome_fantasia, documento, status, origem_cadastro)
         values ($1, 'E Ltda', 'E', $2, 'ativa', 'plataforma')
         on conflict ${alvo} do nothing`,
        [randomUUID(), documento],
      );
    await expect(comConflito('(documento)')).rejects.toMatchObject({ code: '42P10' });
    const resultado = await comConflito(`(documento) where status <> 'rejeitada'`);
    expect(resultado.rowCount).toBe(0);
  });
});
