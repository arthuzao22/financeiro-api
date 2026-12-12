import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { Banco, type Tx } from '../banco.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');

afterAll(async () => {
  await banco.encerrar();
});

interface Contexto {
  usuario: string;
  org: string;
  usuarioId: string;
  sistema: string;
  admin: string;
  grupo: string;
  contraparte: string;
  somenteLeitura: string;
}

/** Lê as variáveis do RLS como a transação as vê (vazio = não definida nesta transação). */
async function lerContexto(tx: Tx): Promise<Contexto> {
  const [linha] = await tx.$queryRaw<Contexto[]>`select
    current_user::text as usuario,
    coalesce(current_setting('app.org_id', true), '') as org,
    coalesce(current_setting('app.usuario_id', true), '') as "usuarioId",
    coalesce(current_setting('app.sistema', true), '') as sistema,
    coalesce(current_setting('app.admin', true), '') as admin,
    coalesce(current_setting('app.grupo_id', true), '') as grupo,
    coalesce(current_setting('app.org_contraparte', true), '') as contraparte,
    coalesce(current_setting('app.somente_leitura', true), '') as "somenteLeitura"`;
  if (linha === undefined) throw new Error('sem linha');
  return linha;
}

const VAZIO = {
  org: '',
  usuarioId: '',
  sistema: '',
  admin: '',
  grupo: '',
  contraparte: '',
  somenteLeitura: '',
};

describe('Banco: contextos do RLS', () => {
  it('conecta como zflow_api, que não é superusuário nem ignora o RLS', async () => {
    const papel = await banco.comSistema(
      async (tx) =>
        tx.$queryRaw<{ usuario: string; privilegiado: boolean }[]>`select current_user::text as usuario,
          (rolsuper or rolbypassrls) as privilegiado from pg_roles where rolname = current_user`,
    );
    expect(papel).toEqual([{ usuario: 'zflow_api', privilegiado: false }]);
  });

  it('comTenant define empresa e usuário, e nada mais', async () => {
    const ator = { organizacaoId: randomUUID(), usuarioId: randomUUID() };
    const contexto = await banco.comTenant(ator, lerContexto);
    expect(contexto).toEqual({
      ...VAZIO,
      usuario: 'zflow_api',
      org: ator.organizacaoId,
      usuarioId: ator.usuarioId,
    });
  });

  it('comUsuario, comAdmin e comSistema definem só o que lhes cabe', async () => {
    const usuarioId = randomUUID();
    expect(await banco.comUsuario(usuarioId, lerContexto)).toEqual({
      ...VAZIO,
      usuario: 'zflow_api',
      usuarioId,
    });
    expect(await banco.comAdmin({ usuarioId }, lerContexto)).toEqual({
      ...VAZIO,
      usuario: 'zflow_api',
      usuarioId,
      admin: 'on',
    });
    expect(await banco.comSistema(lerContexto)).toEqual({ ...VAZIO, usuario: 'zflow_api', sistema: 'on' });
  });

  it('comContexto leva grupo, contraparte e somente leitura (base do comGrupo e comIntragrupo)', async () => {
    const [org, grupo, contraparte] = [randomUUID(), randomUUID(), randomUUID()];
    const contexto = await banco.comContexto(
      {
        organizacaoId: org,
        usuarioId: null,
        sistema: false,
        grupoId: grupo,
        contraparteId: contraparte,
        somenteLeitura: true,
      },
      lerContexto,
    );
    expect(contexto).toEqual({
      ...VAZIO,
      usuario: 'zflow_api',
      org,
      grupo,
      contraparte,
      somenteLeitura: 'on',
    });
  });

  it('o contexto não vaza para a transação seguinte (mesma conexão do pool)', async () => {
    await banco.comTenant({ organizacaoId: randomUUID(), usuarioId: randomUUID() }, lerContexto);
    await banco.comSistema(lerContexto);
    const vazio = { organizacaoId: null, usuarioId: null, sistema: false };
    for (let i = 0; i < 3; i += 1) {
      expect(await banco.comContexto(vazio, lerContexto)).toEqual({ ...VAZIO, usuario: 'zflow_api' });
    }
  });

  it('erro dentro da operação desfaz a transação inteira', async () => {
    const falha = banco.comSistema(async (tx) => {
      await lerContexto(tx);
      throw new Error('falhou no meio');
    });
    await expect(falha).rejects.toThrow('falhou no meio');
    expect(
      await banco.comContexto({ organizacaoId: null, usuarioId: null, sistema: false }, lerContexto),
    ).toEqual({
      ...VAZIO,
      usuario: 'zflow_api',
    });
  });
});

describe('Banco: verificarConexao', () => {
  it('true com o banco no ar e false com o banco fora', async () => {
    expect(await banco.verificarConexao()).toBe(true);
    const fora = new Banco('postgres://zflow_api:x@127.0.0.1:5499/zflow_teste');
    expect(await fora.verificarConexao()).toBe(false);
    await fora.encerrar();
  });
});
