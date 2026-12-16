// S2.9 · Banco.comSuporte: o admin da plataforma lê dados de uma empresa (acesso excepcional),
// grava a auditoria e o resto da transação fica READ ONLY no Postgres. Várias políticas aceitam
// app_admin() sem NOT app_somente_leitura() (usuarios, planos...): sem o READ ONLY, o admin em
// "somente leitura" ainda conseguiria escrever nelas.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { Banco, type Tx } from '../banco.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');
/** Dono do schema: ignora o RLS (sem FORCE). Só para preparar linhas e conferir o resultado. */
const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });

afterAll(async () => {
  await banco.encerrar();
  await dono.end();
});

const SOMENTE_LEITURA = /25006|read-only transaction/i;
const NOME_ORIGINAL = 'Teste';
const MENSALIDADE_ORIGINAL = '199.90';

async function criarUsuario(): Promise<string> {
  const id = randomUUID();
  await dono.query(`insert into usuarios (id, nome, email, senha_hash) values ($1, $2, $3, 'hash')`, [
    id,
    NOME_ORIGINAL,
    `u-${id}@teste.local`,
  ]);
  return id;
}

async function criarPlano(): Promise<string> {
  const id = randomUUID();
  await dono.query(`insert into planos (id, codigo, nome, mensalidade) values ($1, $2, 'Essencial', $3)`, [
    id,
    `plano-${id}`,
    MENSALIDADE_ORIGINAL,
  ]);
  return id;
}

/** Auditoria do acesso excepcional, como o `Auditor` grava (sem empresa no contexto do admin). */
function auditarAcesso(adminId: string, entidadeId: string): (tx: Tx) => Promise<void> {
  return async (tx) => {
    await tx.auditoriaLog.create({
      data: {
        usuarioId: adminId,
        acao: 'acesso_excepcional',
        entidadeTipo: 'organizacao',
        entidadeId,
        acessoExcepcional: true,
      },
    });
  };
}

async function contarAuditorias(entidadeId: string): Promise<number> {
  const resultado = await dono.query<{ total: string }>(
    `select count(*)::text as total from auditoria_logs
      where entidade_id = $1 and acao = 'acesso_excepcional' and acesso_excepcional`,
    [entidadeId],
  );
  return Number(resultado.rows[0]?.total);
}

describe('Banco.comSuporte: contexto e auditoria', () => {
  it('define admin + somente leitura em nome do admin e devolve o resultado de ler', async () => {
    const adminId = randomUUID();
    const contexto = await banco.comSuporte(
      { usuarioId: adminId },
      async () => Promise.resolve(),
      async (tx) =>
        tx.$queryRaw<{ usuario: string; admin: string; leitura: string; org: string; ro: string }[]>`select
          current_setting('app.usuario_id', true) as usuario,
          current_setting('app.admin', true) as admin,
          current_setting('app.somente_leitura', true) as leitura,
          coalesce(current_setting('app.org_id', true), '') as org,
          current_setting('transaction_read_only') as ro`,
    );
    expect(contexto).toEqual([{ usuario: adminId, admin: 'on', leitura: 'on', org: '', ro: 'on' }]);
  });

  it('o PG16 aceita SET TRANSACTION READ ONLY depois de um INSERT, e a auditoria fica após o COMMIT', async () => {
    const adminId = randomUUID();
    const alvo = randomUUID();
    const lido = await banco.comSuporte({ usuarioId: adminId }, auditarAcesso(adminId, alvo), async (tx) => {
      const [linha] = await tx.$queryRaw<
        { ro: string }[]
      >`select current_setting('transaction_read_only') as ro`;
      return linha?.ro;
    });
    expect(lido).toBe('on');
    expect(await contarAuditorias(alvo)).toBe(1);
  });

  it('erro em ler desfaz tudo, inclusive a auditoria', async () => {
    const adminId = randomUUID();
    const alvo = randomUUID();
    const falha = banco.comSuporte({ usuarioId: adminId }, auditarAcesso(adminId, alvo), async (tx) => {
      await tx.$queryRaw`select 1`;
      throw new Error('falhou na leitura');
    });
    await expect(falha).rejects.toThrow('falhou na leitura');
    expect(await contarAuditorias(alvo)).toBe(0);
  });

  it('erro em auditar impede a leitura', async () => {
    let leu = false;
    const falha = banco.comSuporte(
      { usuarioId: randomUUID() },
      async () => Promise.reject(new Error('falhou na auditoria')),
      async () => {
        leu = true;
        return Promise.resolve();
      },
    );
    await expect(falha).rejects.toThrow('falhou na auditoria');
    expect(leu).toBe(false);
  });
});

describe('Banco.comSuporte: escrita recusada pelo Postgres dentro de ler', () => {
  it('controle: sem o READ ONLY, admin com somenteLeitura ainda altera usuarios (o motivo do comSuporte)', async () => {
    const usuarioId = await criarUsuario();
    const contexto = {
      organizacaoId: null,
      usuarioId: randomUUID(),
      sistema: false,
      admin: true,
      somenteLeitura: true,
    };
    const alteradas = await banco.comContexto(
      contexto,
      async (tx) => tx.$executeRaw`update usuarios set nome = 'Alterado' where id = ${usuarioId}::uuid`,
    );
    expect(alteradas).toBe(1);
  });

  it('UPDATE em usuarios e em planos falha com 25006 e nada muda', async () => {
    const [usuarioId, planoId] = [await criarUsuario(), await criarPlano()];
    const admin = { usuarioId: randomUUID() };
    const semAuditoria = async (): Promise<void> => Promise.resolve();
    const emUsuarios = banco.comSuporte(
      admin,
      semAuditoria,
      async (tx) => tx.$executeRaw`update usuarios set nome = 'Alterado' where id = ${usuarioId}::uuid`,
    );
    await expect(emUsuarios).rejects.toThrow(SOMENTE_LEITURA);
    const emPlanos = banco.comSuporte(admin, semAuditoria, async (tx) =>
      tx.plano.update({ where: { id: planoId }, data: { mensalidade: '1.00' } }),
    );
    await expect(emPlanos).rejects.toThrow(SOMENTE_LEITURA);
    const usuario = await dono.query<{ nome: string }>('select nome from usuarios where id = $1', [
      usuarioId,
    ]);
    const plano = await dono.query<{ m: string }>('select mensalidade::text as m from planos where id = $1', [
      planoId,
    ]);
    expect([usuario.rows[0]?.nome, plano.rows[0]?.m]).toEqual([NOME_ORIGINAL, MENSALIDADE_ORIGINAL]);
  });

  it('INSERT no outbox e na auditoria são recusados depois do READ ONLY', async () => {
    const admin = { usuarioId: randomUUID() };
    const semAuditoria = async (): Promise<void> => Promise.resolve();
    const noOutbox = banco.comSuporte(
      admin,
      semAuditoria,
      async (tx) =>
        tx.$executeRaw`insert into eventos_outbox (tipo, agregado_tipo, agregado_id, payload)
        values ('teste', 'teste', ${randomUUID()}::uuid, '{}'::jsonb)`,
    );
    await expect(noOutbox).rejects.toThrow(SOMENTE_LEITURA);
    const alvo = randomUUID();
    const auditoriaTardia = banco.comSuporte(admin, semAuditoria, auditarAcesso(admin.usuarioId, alvo));
    await expect(auditoriaTardia).rejects.toThrow(SOMENTE_LEITURA);
  });

  it('ler não consegue voltar a transação para READ WRITE', async () => {
    const voltar = banco.comSuporte(
      { usuarioId: randomUUID() },
      async () => Promise.resolve(),
      async (tx) => tx.$executeRaw`set transaction read write`,
    );
    await expect(voltar).rejects.toThrow(/25001|read-write mode must be set before any query/i);
  });

  it('SELECT funciona: o admin lê usuarios e planos', async () => {
    const [usuarioId, planoId] = [await criarUsuario(), await criarPlano()];
    const lido = await banco.comSuporte(
      { usuarioId: randomUUID() },
      async () => Promise.resolve(),
      async (tx) => ({
        usuario: (await tx.usuario.findUnique({ where: { id: usuarioId }, select: { nome: true } }))?.nome,
        plano: (await tx.plano.findUnique({ where: { id: planoId }, select: { nome: true } }))?.nome,
      }),
    );
    expect(lido).toEqual({ usuario: NOME_ORIGINAL, plano: 'Essencial' });
  });
});
