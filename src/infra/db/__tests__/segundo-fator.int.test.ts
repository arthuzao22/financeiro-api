// S2.4a · migration 04 segundo_fator (P-19, D35 b, D36): o segredo TOTP só é visto e gravado pelo
// próprio usuário e pelo sistema; ninguém apaga; ultimo_passo só cresce; ativado_em e o segredo
// não voltam atrás fora do sistema; sessoes.segundo_fator_em só de nulo para um valor.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { Banco, type Tx } from '../banco.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');
/** Dono do schema: ignora o RLS (sem FORCE), mas não os triggers. Só para preparar linhas. */
const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });

afterAll(async () => {
  await banco.encerrar();
  await dono.end();
});

const SEGREDO = 'v1:aXY=:dGFn:ZGFkbw==';
const OUTRO_SEGREDO = 'v1:aXYy:dGFnMg==:ZGFkbzI=';
const HASH_CODIGO = 'a'.repeat(64);

async function criarUsuario(adminPlataforma = false): Promise<string> {
  const id = randomUUID();
  const conexao = await dono.connect();
  try {
    await conexao.query('begin');
    // Admin da plataforma só nasce pelo sistema (política usuarios.gravar); o dono segue o mesmo caminho.
    await conexao.query(`select set_config('app.sistema', 'on', true)`);
    await conexao.query(
      `insert into usuarios (id, nome, email, senha_hash, admin_plataforma) values ($1, 'Teste', $2, 'hash', $3)`,
      [id, `u-${id}@teste.local`, adminPlataforma],
    );
    await conexao.query('commit');
  } finally {
    conexao.release();
  }
  return id;
}

async function criarEmpresa(): Promise<string> {
  const id = randomUUID();
  const documento = Array.from({ length: 14 }, () => Math.floor(Math.random() * 10).toString()).join('');
  await dono.query(
    `insert into organizacoes (id, razao_social, nome_fantasia, documento, status, origem_cadastro)
     values ($1, 'Empresa Teste Ltda', 'Empresa', $2, 'ativa', 'plataforma')`,
    [id, documento],
  );
  return id;
}

async function vincular(organizacaoId: string, usuarioId: string): Promise<void> {
  const conexao = await dono.connect();
  try {
    await conexao.query('begin');
    await conexao.query(`select set_config('app.sistema', 'on', true)`);
    await conexao.query(
      `insert into organizacao_usuarios (id, organizacao_id, usuario_id, papel, status)
       values ($1, $2, $3, 'financeiro', 'ativo')`,
      [randomUUID(), organizacaoId, usuarioId],
    );
    await conexao.query('commit');
  } finally {
    conexao.release();
  }
}

/** Segundo fator pelo próprio usuário (comUsuario): nasce pendente. */
async function cadastrar(usuarioId: string): Promise<void> {
  await banco.comUsuario(usuarioId, async (tx) =>
    tx.usuarioSegundoFator.create({
      data: { usuarioId, segredoCifrado: SEGREDO, codigosRecuperacaoHash: [HASH_CODIGO] },
    }),
  );
}

/** Cadastro já ativado (passo 100), como depois do primeiro código válido. */
async function cadastrarAtivado(usuarioId: string): Promise<void> {
  await cadastrar(usuarioId);
  await banco.comUsuario(usuarioId, async (tx) =>
    tx.usuarioSegundoFator.update({
      where: { usuarioId },
      data: { ativadoEm: new Date(), ultimoPasso: 100n },
    }),
  );
}

const contar = (usuarioId: string) => async (tx: Tx) =>
  tx.usuarioSegundoFator.count({ where: { usuarioId } });

async function criarSessao(usuarioId: string): Promise<string> {
  const id = randomUUID();
  await dono.query(
    `insert into sessoes (id, usuario_id, token_hash, expira_em) values ($1, $2, $3, now() + interval '1 day')`,
    [id, usuarioId, `hash-${id}`],
  );
  return id;
}

describe('segundo_fator: RLS e GRANT (D36)', () => {
  it('só o próprio usuário e o sistema leem; outro usuário, colega e admin da plataforma não', async () => {
    const organizacaoId = await criarEmpresa();
    const dona = await criarUsuario(true);
    const colega = await criarUsuario();
    await vincular(organizacaoId, dona);
    await vincular(organizacaoId, colega);
    const outroAdmin = await criarUsuario(true);
    const estranho = await criarUsuario();
    await cadastrar(dona);

    expect(await banco.comUsuario(dona, contar(dona))).toBe(1);
    expect(await banco.comSistema(contar(dona))).toBe(1);
    expect(await banco.comUsuario(estranho, contar(dona))).toBe(0);
    expect(await banco.comTenant({ organizacaoId, usuarioId: colega }, contar(dona))).toBe(0);
    expect(await banco.comAdmin({ usuarioId: outroAdmin }, contar(dona))).toBe(0);
    expect(
      await banco.comContexto({ organizacaoId: null, usuarioId: null, sistema: false }, contar(dona)),
    ).toBe(0);
  });

  it('ninguém grava o segundo fator de outro (nem o admin da plataforma)', async () => {
    const alvo = await criarUsuario(true);
    const admin = await criarUsuario(true);
    await expect(
      banco.comAdmin({ usuarioId: admin }, async (tx) =>
        tx.usuarioSegundoFator.createMany({ data: [{ usuarioId: alvo, segredoCifrado: SEGREDO }] }),
      ),
    ).rejects.toThrow(/row-level security/);

    await cadastrar(alvo);
    const alterados = await banco.comAdmin({ usuarioId: admin }, async (tx) =>
      tx.usuarioSegundoFator.updateMany({
        where: { usuarioId: alvo },
        data: { segredoCifrado: OUTRO_SEGREDO },
      }),
    );
    expect(alterados.count).toBe(0);
  });

  it('zflow_app não apaga (nem no contexto sistema)', async () => {
    const usuario = await criarUsuario(true);
    await cadastrar(usuario);
    await expect(
      banco.comSistema(async (tx) => tx.usuarioSegundoFator.deleteMany({ where: { usuarioId: usuario } })),
    ).rejects.toThrow(/permission denied/);
    await expect(
      banco.comUsuario(usuario, async (tx) =>
        tx.usuarioSegundoFator.deleteMany({ where: { usuarioId: usuario } }),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('usuario_id e created_at não estão no GRANT UPDATE', async () => {
    const usuario = await criarUsuario(true);
    await cadastrar(usuario);
    await expect(
      banco.comSistema(
        async (tx) =>
          tx.$executeRaw`update usuarios_segundo_fator set created_at = now() where usuario_id = ${usuario}::uuid`,
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('CHECKs: segredo só cifrado (v1:iv:tag:dado) e códigos só em SHA-256 hex', async () => {
    const usuario = await criarUsuario(true);
    const inserir = async (segredo: string, codigos: string[]): Promise<unknown> =>
      banco.comUsuario(usuario, async (tx) =>
        tx.usuarioSegundoFator.createMany({
          data: [{ usuarioId: usuario, segredoCifrado: segredo, codigosRecuperacaoHash: codigos }],
        }),
      );
    await expect(inserir('JBSWY3DPEHPK3PXP', [])).rejects.toThrow(/usuarios_segundo_fator_segredo_ck/);
    await expect(inserir(SEGREDO, ['12345678'])).rejects.toThrow(/usuarios_segundo_fator_codigos_ck/);
    await expect(inserir(SEGREDO, [HASH_CODIGO, 'B'.repeat(64)])).rejects.toThrow(
      /usuarios_segundo_fator_codigos_ck/,
    );
    await expect(inserir(SEGREDO, [HASH_CODIGO, 'b'.repeat(64)])).resolves.toBeDefined();
  });
});

describe('segundo_fator: trigger de proteção (D36)', () => {
  it('fora do sistema, o cadastro nasce pendente (ativado_em nulo)', async () => {
    const usuario = await criarUsuario(true);
    await expect(
      banco.comUsuario(usuario, async (tx) =>
        tx.usuarioSegundoFator.create({
          data: { usuarioId: usuario, segredoCifrado: SEGREDO, ativadoEm: new Date() },
        }),
      ),
    ).rejects.toThrow(/nasce pendente/);
  });

  it('ultimo_passo só cresce, para todos (inclusive sistema)', async () => {
    const usuario = await criarUsuario(true);
    await cadastrarAtivado(usuario);
    const definirPasso = async (passo: bigint | null, sistema: boolean): Promise<unknown> => {
      const operacao = async (tx: Tx): Promise<unknown> =>
        tx.usuarioSegundoFator.update({ where: { usuarioId: usuario }, data: { ultimoPasso: passo } });
      return sistema ? banco.comSistema(operacao) : banco.comUsuario(usuario, operacao);
    };
    await expect(definirPasso(99n, false)).rejects.toThrow(/só cresce/);
    await expect(definirPasso(null, false)).rejects.toThrow(/só cresce/);
    await expect(definirPasso(50n, true)).rejects.toThrow(/só cresce/);
    await expect(definirPasso(101n, false)).resolves.toBeDefined();
  });

  it('ativado_em não volta a nulo nem muda fora do sistema; o sistema faz o recadastro', async () => {
    const usuario = await criarUsuario(true);
    await cadastrarAtivado(usuario);
    const atualizar = async (data: Record<string, unknown>): Promise<unknown> =>
      banco.comUsuario(usuario, async (tx) =>
        tx.usuarioSegundoFator.update({ where: { usuarioId: usuario }, data }),
      );
    await expect(atualizar({ ativadoEm: null })).rejects.toThrow(/só passa de nulo/);
    await expect(atualizar({ ativadoEm: new Date('2020-01-01T00:00:00Z') })).rejects.toThrow(
      /só passa de nulo/,
    );

    // Recadastro (script em comSistema): troca o segredo, zera ativado_em e os códigos.
    await banco.comSistema(async (tx) =>
      tx.usuarioSegundoFator.update({
        where: { usuarioId: usuario },
        data: { segredoCifrado: OUTRO_SEGREDO, ativadoEm: null, codigosRecuperacaoHash: [] },
      }),
    );
    const linha = await banco.comUsuario(usuario, async (tx) =>
      tx.usuarioSegundoFator.findUniqueOrThrow({ where: { usuarioId: usuario } }),
    );
    expect(linha).toMatchObject({
      segredoCifrado: OUTRO_SEGREDO,
      ativadoEm: null,
      codigosRecuperacaoHash: [],
    });
  });

  it('o segredo não muda depois de ativado (fora do sistema); pendente, o próprio pode trocar', async () => {
    const pendente = await criarUsuario(true);
    await cadastrar(pendente);
    await expect(
      banco.comUsuario(pendente, async (tx) =>
        tx.usuarioSegundoFator.update({
          where: { usuarioId: pendente },
          data: { segredoCifrado: OUTRO_SEGREDO },
        }),
      ),
    ).resolves.toBeDefined();

    const ativado = await criarUsuario(true);
    await cadastrarAtivado(ativado);
    await expect(
      banco.comUsuario(ativado, async (tx) =>
        tx.usuarioSegundoFator.update({
          where: { usuarioId: ativado },
          data: { segredoCifrado: OUTRO_SEGREDO },
        }),
      ),
    ).rejects.toThrow(/só muda no recadastro/);
  });

  it('o próprio consome um código de recuperação depois de ativado', async () => {
    const usuario = await criarUsuario(true);
    await cadastrarAtivado(usuario);
    await expect(
      banco.comUsuario(usuario, async (tx) =>
        tx.usuarioSegundoFator.update({
          where: { usuarioId: usuario },
          data: { codigosRecuperacaoHash: [] },
        }),
      ),
    ).resolves.toBeDefined();
  });
});

describe('sessoes.segundo_fator_em (D36)', () => {
  const marcar = (sessaoId: string, valor: Date | null) => async (tx: Tx) =>
    tx.sessao.updateMany({ where: { id: sessaoId }, data: { segundoFatorEm: valor } });

  it('o dono da sessão grava de nulo para um valor; depois não muda nem volta a nulo', async () => {
    const usuario = await criarUsuario(true);
    const sessao = await criarSessao(usuario);
    expect((await banco.comUsuario(usuario, marcar(sessao, new Date()))).count).toBe(1);
    await expect(banco.comUsuario(usuario, marcar(sessao, new Date()))).rejects.toThrow(/só passa de nulo/);
    await expect(banco.comUsuario(usuario, marcar(sessao, null))).rejects.toThrow(/só passa de nulo/);
    await expect(banco.comSistema(marcar(sessao, null))).rejects.toThrow(/só passa de nulo/);
  });

  it('o admin da plataforma não confirma o segundo fator da sessão de outro', async () => {
    const usuario = await criarUsuario(true);
    const admin = await criarUsuario(true);
    const sessao = await criarSessao(usuario);
    await expect(banco.comAdmin({ usuarioId: admin }, marcar(sessao, new Date()))).rejects.toThrow(
      /só o dono/,
    );
  });

  it('a sessão continua: o dono ainda atualiza ultimo_uso_em e revoga', async () => {
    const usuario = await criarUsuario(true);
    const sessao = await criarSessao(usuario);
    await banco.comUsuario(usuario, marcar(sessao, new Date()));
    const resultado = await banco.comUsuario(usuario, async (tx) =>
      tx.sessao.updateMany({
        where: { id: sessao },
        data: { ultimoUsoEm: new Date(), revogadaEm: new Date() },
      }),
    );
    expect(resultado.count).toBe(1);
  });
});
