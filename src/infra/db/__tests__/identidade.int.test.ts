// S1.1 · migration 02 identidade (docs/04 P06): RLS de empresas, grupos e identidade; CHECKs e
// únicos; funções de grupo e de autenticação; caminhos de banco que a autenticação (S1.3) usa.
import { randomInt, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { Banco, type Tx } from '../banco.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');
/** Dono do schema: ignora o RLS (sem FORCE). Só para preparar linhas e provar CHECKs e FKs. */
const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });

afterAll(async () => {
  await banco.encerrar();
  await dono.end();
});

const SEM_CONTEXTO = { organizacaoId: null, usuarioId: null, sistema: false };
const UMA_HORA_MS = 3_600_000;
/** Marcador de senha inutilizável (migration identidade_convite): começa com '!'. */
const SENHA_INUTILIZAVEL = '!convite';

/** CNPJ de teste no formato do CHECK (o dígito verificador é conferido na aplicação). */
function novoDocumento(): string {
  return Array.from({ length: 14 }, () => randomInt(10).toString()).join('');
}

async function criarUsuario(opcoes: { ativo?: boolean } = {}): Promise<string> {
  const id = randomUUID();
  await dono.query(
    `insert into usuarios (id, nome, email, senha_hash, ativo) values ($1, 'Teste', $2, 'hash', $3)`,
    [id, `u-${id}@teste.local`, opcoes.ativo ?? true],
  );
  return id;
}

async function criarEmpresa(grupoId: string | null = null): Promise<string> {
  const id = randomUUID();
  await dono.query(
    `insert into organizacoes (id, razao_social, nome_fantasia, documento, status, origem_cadastro, grupo_id)
     values ($1, 'Empresa Teste Ltda', 'Empresa', $2, 'ativa', 'plataforma', $3)`,
    [id, novoDocumento(), grupoId],
  );
  return id;
}

/**
 * Comando do dono numa transação com `app.sistema` local: os triggers de proteção (vínculo,
 * sessão, colunas da empresa) também valem para o dono, como para uma correção manual de dados.
 */
async function comoSistema(sql: string, parametros: unknown[]): Promise<void> {
  const conexao = await dono.connect();
  try {
    await conexao.query('begin');
    await conexao.query(`select set_config('app.sistema', 'on', true)`);
    await conexao.query(sql, parametros);
    await conexao.query('commit');
  } catch (erro) {
    await conexao.query('rollback');
    throw erro;
  } finally {
    conexao.release();
  }
}

async function vincular(organizacaoId: string, usuarioId: string, status = 'ativo'): Promise<void> {
  await comoSistema(
    `insert into organizacao_usuarios (id, organizacao_id, usuario_id, papel, status)
     values ($1, $2, $3, 'financeiro', $4)`,
    [randomUUID(), organizacaoId, usuarioId, status],
  );
}

/** Empresa com um usuário vinculado: o ator de comTenant. */
async function novaEmpresaComUsuario(): Promise<{ organizacaoId: string; usuarioId: string }> {
  const organizacaoId = await criarEmpresa();
  const usuarioId = await criarUsuario();
  await vincular(organizacaoId, usuarioId);
  return { organizacaoId, usuarioId };
}

/** Grupo com duas empresas (a primeira é a titular), criado numa transação (FK adiável). */
async function novoGrupo(): Promise<{ grupoId: string; titularId: string; outraId: string }> {
  const grupoId = randomUUID();
  const titularId = randomUUID();
  const conexao = await dono.connect();
  try {
    await conexao.query('begin');
    await conexao.query(
      `insert into grupos_economicos (id, nome, titular_organizacao_id) values ($1, 'Grupo', $2)`,
      [grupoId, titularId],
    );
    await conexao.query(
      `insert into organizacoes (id, razao_social, nome_fantasia, documento, status, origem_cadastro, grupo_id)
       values ($1, 'Titular Ltda', 'Titular', $2, 'ativa', 'plataforma', $3)`,
      [titularId, novoDocumento(), grupoId],
    );
    await conexao.query('commit');
  } finally {
    conexao.release();
  }
  return { grupoId, titularId, outraId: await criarEmpresa(grupoId) };
}

async function vincularAoGrupo(grupoId: string, usuarioId: string, status = 'ativo'): Promise<void> {
  await dono.query(`insert into grupo_usuarios (id, grupo_id, usuario_id, status) values ($1, $2, $3, $4)`, [
    randomUUID(),
    grupoId,
    usuarioId,
    status,
  ]);
}

/** Sessão aberta por 1 hora; `vencida` cria uma que expirou há 1 hora. */
async function criarSessao(
  usuarioId: string,
  organizacaoAtivaId: string | null,
  vencida = false,
): Promise<string> {
  const tokenHash = `hash-${randomUUID()}`;
  const desvio = vencida ? '-2 hours' : '0 hours';
  await dono.query(
    `insert into sessoes (id, usuario_id, token_hash, organizacao_ativa_id, criada_em, expira_em)
     values ($1, $2, $3, $4, now() + $5::interval, now() + $5::interval + interval '1 hour')`,
    [randomUUID(), usuarioId, tokenHash, organizacaoAtivaId, desvio],
  );
  return tokenHash;
}

const contarOrganizacao = (id: string) => async (tx: Tx) => tx.organizacao.count({ where: { id } });
const contarGrupo = (id: string) => async (tx: Tx) => tx.grupoEconomico.count({ where: { id } });

describe('identidade: RLS falha fechado sem contexto', () => {
  it('sem contexto, as sete tabelas de identidade devolvem 0 linhas', async () => {
    const { grupoId, titularId } = await novoGrupo();
    const usuarioId = await criarUsuario();
    await vincular(titularId, usuarioId);
    await vincularAoGrupo(grupoId, usuarioId);
    await criarSessao(usuarioId, titularId);

    const vistos = await banco.comContexto(SEM_CONTEXTO, async (tx) => ({
      usuarios: await tx.usuario.count({ where: { id: usuarioId } }),
      sessoes: await tx.sessao.count({ where: { usuarioId } }),
      organizacoes: await contarOrganizacao(titularId)(tx),
      grupos: await contarGrupo(grupoId)(tx),
      vinculosEmpresa: await tx.organizacaoUsuario.count({ where: { usuarioId } }),
      vinculosGrupo: await tx.grupoUsuario.count({ where: { usuarioId } }),
      tokens: await tx.tokenSenha.count({ where: { usuarioId } }),
    }));
    expect(vistos).toEqual({
      usuarios: 0,
      sessoes: 0,
      organizacoes: 0,
      grupos: 0,
      vinculosEmpresa: 0,
      vinculosGrupo: 0,
      tokens: 0,
    });
  });
});

describe('identidade: isolamento entre empresas', () => {
  it('usuário da empresa A não lê a empresa B, nem os vínculos, usuários e sessões dela', async () => {
    const empresaA = await novaEmpresaComUsuario();
    const empresaB = await novaEmpresaComUsuario();
    await criarSessao(empresaB.usuarioId, empresaB.organizacaoId);

    const vistoPorA = await banco.comTenant(empresaA, async (tx) => ({
      empresa: await contarOrganizacao(empresaB.organizacaoId)(tx),
      vinculos: await tx.organizacaoUsuario.count({ where: { organizacaoId: empresaB.organizacaoId } }),
      usuario: await tx.usuario.count({ where: { id: empresaB.usuarioId } }),
      sessoes: await tx.sessao.count({ where: { usuarioId: empresaB.usuarioId } }),
    }));
    expect(vistoPorA).toEqual({ empresa: 0, vinculos: 0, usuario: 0, sessoes: 0 });

    const vistoPorB = await banco.comTenant(empresaB, async (tx) => ({
      empresa: await contarOrganizacao(empresaB.organizacaoId)(tx),
      usuario: await tx.usuario.count({ where: { id: empresaB.usuarioId } }),
    }));
    expect(vistoPorB).toEqual({ empresa: 1, usuario: 1 });
  });

  it('a empresa vê os colegas da equipe; o usuário vê as empresas em que tem vínculo (comUsuario)', async () => {
    const empresaA = await novaEmpresaComUsuario();
    const colega = await criarUsuario();
    await vincular(empresaA.organizacaoId, colega, 'convidado');
    const outraEmpresa = await criarEmpresa();
    await vincular(outraEmpresa, colega);
    const ativo = await criarUsuario();
    await vincular(empresaA.organizacaoId, ativo);

    const vistos = await banco.comTenant(empresaA, async (tx) => ({
      convidado: await tx.usuario.count({ where: { id: colega } }),
      ativo: await tx.usuario.count({ where: { id: ativo } }),
    }));
    // O convidado ainda não aceitou: nome e telefone não aparecem para a empresa.
    expect(vistos).toEqual({ convidado: 0, ativo: 1 });
    const doColega = await banco.comUsuario(colega, async (tx) =>
      tx.organizacao.count({ where: { id: { in: [empresaA.organizacaoId, outraEmpresa] } } }),
    );
    expect(doColega).toBe(2);
    expect(await banco.comUsuario(await criarUsuario(), contarOrganizacao(outraEmpresa))).toBe(0);
  });

  it('empresa A não grava vínculo nem convite na empresa B', async () => {
    const empresaA = await novaEmpresaComUsuario();
    const empresaB = await novaEmpresaComUsuario();
    const novo = await criarUsuario();

    const vinculo = banco.comTenant(empresaA, async (tx) =>
      tx.organizacaoUsuario.createMany({
        data: [
          {
            id: randomUUID(),
            organizacaoId: empresaB.organizacaoId,
            usuarioId: novo,
            papel: 'leitura',
            status: 'convidado',
          },
        ],
      }),
    );
    await expect(vinculo).rejects.toThrow(/row-level security/i);

    const convite = banco.comTenant(empresaA, async (tx) =>
      tx.tokenSenha.createMany({
        data: [
          {
            id: randomUUID(),
            usuarioId: empresaB.usuarioId,
            organizacaoId: empresaB.organizacaoId,
            finalidade: 'convite',
            tokenHash: `hash-${randomUUID()}`,
            expiraEm: new Date(Date.now() + UMA_HORA_MS),
          },
        ],
      }),
    );
    await expect(convite).rejects.toThrow(/row-level security/i);
  });
});

describe('identidade: grupo econômico (RN-16)', () => {
  it('usuário sem vínculo com o grupo não lê o grupo, nem sendo usuário de uma empresa dele', async () => {
    const { grupoId, titularId, outraId } = await novoGrupo();
    const usuarioDaEmpresa = await criarUsuario();
    await vincular(titularId, usuarioDaEmpresa);
    const ator = { organizacaoId: titularId, usuarioId: usuarioDaEmpresa };

    const visto = await banco.comTenant(ator, async (tx) => ({
      grupo: await contarGrupo(grupoId)(tx),
      vinculos: await tx.grupoUsuario.count({ where: { grupoId } }),
      outraEmpresa: await contarOrganizacao(outraId)(tx),
    }));
    expect(visto).toEqual({ grupo: 0, vinculos: 0, outraEmpresa: 0 });

    const consolidado = { organizacaoId: null, usuarioId: usuarioDaEmpresa, sistema: false, grupoId };
    const noGrupo = await banco.comContexto(consolidado, async (tx) => ({
      grupo: await contarGrupo(grupoId)(tx),
      funcao: await usuarioNoGrupo(tx),
    }));
    expect(noGrupo).toEqual({ grupo: 0, funcao: false });
  });

  it('gestor com vínculo ativo lê o grupo, as empresas e os vínculos dele; suspenso não lê', async () => {
    const { grupoId, titularId, outraId } = await novoGrupo();
    const gestor = await criarUsuario();
    await vincularAoGrupo(grupoId, gestor);
    const suspenso = await criarUsuario();
    await vincularAoGrupo(grupoId, suspenso, 'suspenso');

    const doGestor = await banco.comContexto(
      { organizacaoId: null, usuarioId: gestor, sistema: false, grupoId, somenteLeitura: true },
      async (tx) => ({
        grupo: await contarGrupo(grupoId)(tx),
        empresas: await tx.organizacao.count({ where: { id: { in: [titularId, outraId] } } }),
        vinculos: await tx.grupoUsuario.count({ where: { grupoId } }),
        funcao: await usuarioNoGrupo(tx),
      }),
    );
    expect(doGestor).toEqual({ grupo: 1, empresas: 2, vinculos: 2, funcao: true });

    const doSuspenso = await banco.comContexto(
      { organizacaoId: null, usuarioId: suspenso, sistema: false, grupoId },
      async (tx) => ({ grupo: await contarGrupo(grupoId)(tx), funcao: await usuarioNoGrupo(tx) }),
    );
    expect(doSuspenso).toEqual({ grupo: 0, funcao: false });
  });

  it('app_usuario_no_grupo é falso com o grupo inativo', async () => {
    const { grupoId } = await novoGrupo();
    const gestor = await criarUsuario();
    await vincularAoGrupo(grupoId, gestor);
    await dono.query(`update grupos_economicos set status = 'inativo' where id = $1`, [grupoId]);
    const contexto = { organizacaoId: null, usuarioId: gestor, sistema: false, grupoId };
    expect(await banco.comContexto(contexto, usuarioNoGrupo)).toBe(false);
  });

  it('app_mesmo_grupo: verdadeiro no mesmo grupo; falso entre grupos e para empresa avulsa', async () => {
    const g1 = await novoGrupo();
    const g2 = await novoGrupo();
    const avulsa = await criarEmpresa();
    const ator = await novaEmpresaComUsuario();

    const resultado = await banco.comTenant(ator, async (tx) => ({
      mesmo: await mesmoGrupo(tx, g1.titularId, g1.outraId),
      entreGrupos: await mesmoGrupo(tx, g1.titularId, g2.outraId),
      avulsa: await mesmoGrupo(tx, avulsa, avulsa),
    }));
    expect(resultado).toEqual({ mesmo: true, entreGrupos: false, avulsa: false });
  });

  it('só a plataforma cria grupo e vínculo de grupo; a empresa não', async () => {
    const ator = await novaEmpresaComUsuario();
    const criarGrupo = banco.comTenant(ator, async (tx) =>
      tx.grupoEconomico.createMany({
        data: [{ id: randomUUID(), nome: 'Grupo', titularOrganizacaoId: ator.organizacaoId }],
      }),
    );
    await expect(criarGrupo).rejects.toThrow(/row-level security/i);

    const { grupoId } = await novoGrupo();
    const virarGestor = banco.comTenant(ator, async (tx) =>
      tx.grupoUsuario.createMany({ data: [{ id: randomUUID(), grupoId, usuarioId: ator.usuarioId }] }),
    );
    await expect(virarGestor).rejects.toThrow(/row-level security/i);

    const peloAdmin = await banco.comAdmin({ usuarioId: randomUUID() }, async (tx) =>
      tx.grupoUsuario.create({ data: { id: randomUUID(), grupoId, usuarioId: ator.usuarioId } }),
    );
    expect(peloAdmin.status).toBe('ativo');
  });
});

async function usuarioNoGrupo(tx: Tx): Promise<boolean> {
  const [linha] = await tx.$queryRaw<{ ok: boolean }[]>`select app_usuario_no_grupo() as ok`;
  return linha?.ok ?? false;
}

async function mesmoGrupo(tx: Tx, a: string, b: string): Promise<boolean> {
  const [linha] = await tx.$queryRaw<{ ok: boolean }[]>`select app_mesmo_grupo(${a}::uuid, ${b}::uuid) as ok`;
  return linha?.ok ?? false;
}

describe('identidade: D17, uma empresa em no máximo um grupo', () => {
  it('grupo_id é uma coluna: mudar de grupo tira a empresa do anterior', async () => {
    const g1 = await novoGrupo();
    const g2 = await novoGrupo();
    await banco.comAdmin({ usuarioId: randomUUID() }, async (tx) =>
      tx.organizacao.update({ where: { id: g1.outraId }, data: { grupoId: g2.grupoId } }),
    );
    const { rows } = await dono.query<{ grupo_id: string }>(
      'select grupo_id from organizacoes where id = $1',
      [g1.outraId],
    );
    expect(rows).toEqual([{ grupo_id: g2.grupoId }]);
  });

  it('a titular precisa ser do grupo: titular de outro grupo é recusada no COMMIT', async () => {
    const g1 = await novoGrupo();
    const avulsa = await criarEmpresa();
    await expect(
      dono.query(`insert into grupos_economicos (id, nome, titular_organizacao_id) values ($1, 'G', $2)`, [
        randomUUID(),
        g1.titularId,
      ]),
    ).rejects.toThrow(/grupos_economicos_titular_fk/);
    await expect(
      dono.query(`insert into grupos_economicos (id, nome, titular_organizacao_id) values ($1, 'G', $2)`, [
        randomUUID(),
        avulsa,
      ]),
    ).rejects.toThrow(/grupos_economicos_titular_fk/);
  });

  it('a titular não sai do grupo sem trocar a titular antes', async () => {
    const { titularId } = await novoGrupo();
    // Pelo admin a API recusa (o Prisma traduz para ForeignKeyConstraintViolation, sem o nome).
    const sair = banco.comAdmin({ usuarioId: randomUUID() }, async (tx) =>
      tx.organizacao.update({ where: { id: titularId }, data: { grupoId: null } }),
    );
    await expect(sair).rejects.toThrow();
    // Direto no banco, a FK composta que recusa aparece pelo nome.
    await expect(
      comoSistema('update organizacoes set grupo_id = null where id = $1', [titularId]),
    ).rejects.toThrow(/grupos_economicos_titular_fk/);
    const { rows } = await dono.query<{ n: number }>(
      'select count(*)::int as n from organizacoes where id = $1 and grupo_id is not null',
      [titularId],
    );
    expect(rows[0]?.n).toBe(1);
  });
});

describe('identidade: CHECKs e únicos', () => {
  it('documento único: a segunda empresa com o mesmo CNPJ é recusada', async () => {
    const documento = novoDocumento();
    const inserir = async (): Promise<unknown> =>
      dono.query(
        `insert into organizacoes (id, razao_social, nome_fantasia, documento, origem_cadastro)
         values ($1, 'E Ltda', 'E', $2, 'plataforma')`,
        [randomUUID(), documento],
      );
    await inserir();
    await expect(inserir()).rejects.toThrow(/organizacoes_documento_uk/);
  });

  it('documento fora do formato normalizado (D24) é recusado; CNPJ alfanumérico é aceito', async () => {
    const inserir = async (documento: string): Promise<unknown> =>
      dono.query(
        `insert into organizacoes (id, razao_social, nome_fantasia, documento, origem_cadastro)
         values ($1, 'E Ltda', 'E', $2, 'plataforma')`,
        [randomUUID(), documento],
      );
    await expect(inserir('12.345.678/0001-90')).rejects.toThrow(/organizacoes_documento_ck/);
    await expect(inserir('ab345678000190')).rejects.toThrow(/organizacoes_documento_ck/);
    await expect(inserir(`AB${novoDocumento().slice(2)}`)).resolves.toBeDefined();
  });

  it('status, origem, papel e finalidade inválidos são recusados', async () => {
    const empresa = await criarEmpresa();
    const usuario = await criarUsuario();
    const inserirEmpresa = async (status: string, origem: string): Promise<unknown> =>
      dono.query(
        `insert into organizacoes (id, razao_social, nome_fantasia, documento, status, origem_cadastro)
         values ($1, 'E Ltda', 'E', $2, $3, $4)`,
        [randomUUID(), novoDocumento(), status, origem],
      );
    await expect(inserirEmpresa('aprovada', 'plataforma')).rejects.toThrow(/organizacoes_status_ck/);
    await expect(inserirEmpresa('ativa', 'importada')).rejects.toThrow(/organizacoes_origem_cadastro_ck/);
    await expect(
      comoSistema(
        `insert into organizacao_usuarios (id, organizacao_id, usuario_id, papel) values ($1, $2, $3, 'dono')`,
        [randomUUID(), empresa, usuario],
      ),
    ).rejects.toThrow(/organizacao_usuarios_papel_ck/);
    await expect(
      dono.query(
        `insert into tokens_senha (id, usuario_id, finalidade, token_hash, expira_em)
         values ($1, $2, 'login', 'h', now() + interval '1 hour')`,
        [randomUUID(), usuario],
      ),
    ).rejects.toThrow(/tokens_senha_finalidade_ck/);
  });

  it('status inválido de vínculo e de grupo é recusado', async () => {
    const { grupoId } = await novoGrupo();
    const usuario = await criarUsuario();
    await expect(vincularAoGrupo(grupoId, usuario, 'convidado')).rejects.toThrow(/grupo_usuarios_status_ck/);
    await expect(
      dono.query(`update grupos_economicos set status = 'suspenso' where id = $1`, [grupoId]),
    ).rejects.toThrow(/grupos_economicos_status_ck/);
    await expect(vincular(await criarEmpresa(), usuario, 'removido')).rejects.toThrow(
      /organizacao_usuarios_status_ck/,
    );
  });

  it('e-mail único sem diferença de caixa; um vínculo por empresa e usuário', async () => {
    const id = await criarUsuario();
    await expect(
      dono.query(`insert into usuarios (id, nome, email, senha_hash) values ($1, 'X', $2, 'h')`, [
        randomUUID(),
        `U-${id.toUpperCase()}@TESTE.LOCAL`,
      ]),
    ).rejects.toThrow(/usuarios_email_uk/);

    const empresa = await criarEmpresa();
    await vincular(empresa, id);
    await expect(vincular(empresa, id)).rejects.toThrow(/organizacao_usuarios_uk/);
  });

  it('convite com empresa exige o vínculo (FK composta) e só na finalidade convite', async () => {
    const empresa = await criarEmpresa();
    const usuario = await criarUsuario();
    const token = async (finalidade: string): Promise<unknown> =>
      dono.query(
        `insert into tokens_senha (id, usuario_id, organizacao_id, finalidade, token_hash, expira_em)
         values ($1, $2, $3, $4, $5, now() + interval '1 hour')`,
        [randomUUID(), usuario, empresa, finalidade, `hash-${randomUUID()}`],
      );
    await expect(token('convite')).rejects.toThrow(/tokens_senha_vinculo_fk/);
    await vincular(empresa, usuario, 'convidado');
    await expect(token('redefinir_senha')).rejects.toThrow(/tokens_senha_organizacao_ck/);
    await expect(token('convite')).resolves.toBeDefined();
  });
});

describe('identidade: a empresa não altera o que é da plataforma', () => {
  it('a empresa altera o fuso, mas não o próprio status nem o grupo (trigger, 42501)', async () => {
    const ator = await novaEmpresaComUsuario();
    const atualizada = await banco.comTenant(ator, async (tx) =>
      tx.organizacao.update({ where: { id: ator.organizacaoId }, data: { fuso: 'America/Manaus' } }),
    );
    expect(atualizada.fuso).toBe('America/Manaus');

    const status = banco.comTenant(ator, async (tx) =>
      tx.organizacao.update({ where: { id: ator.organizacaoId }, data: { status: 'suspensa' } }),
    );
    await expect(status).rejects.toThrow(/só mudam pela plataforma/);

    const { grupoId } = await novoGrupo();
    const grupo = banco.comTenant(ator, async (tx) =>
      tx.organizacao.update({ where: { id: ator.organizacaoId }, data: { grupoId } }),
    );
    await expect(grupo).rejects.toThrow(/só mudam pela plataforma/);

    const peloAdmin = await banco.comAdmin({ usuarioId: randomUUID() }, async (tx) =>
      tx.organizacao.update({ where: { id: ator.organizacaoId }, data: { status: 'suspensa' } }),
    );
    expect(peloAdmin.status).toBe('suspensa');
  });

  it('em somente leitura (comGrupo), nem o fuso da própria empresa é alterado', async () => {
    const ator = await novaEmpresaComUsuario();
    const contexto = { ...ator, sistema: false, somenteLeitura: true };
    const alterar = banco.comContexto(
      contexto,
      async (tx) =>
        tx.$executeRaw`update organizacoes set fuso = 'America/Manaus' where id = ${ator.organizacaoId}::uuid`,
    );
    await expect(alterar).rejects.toThrow(/row-level security/i);
  });

  it('a aplicação não promove a admin da plataforma nem apaga empresa (permission denied)', async () => {
    const ator = await novaEmpresaComUsuario();
    const promover = banco.comUsuario(ator.usuarioId, async (tx) =>
      tx.usuario.update({ where: { id: ator.usuarioId }, data: { adminPlataforma: true } }),
    );
    await expect(promover).rejects.toThrow(/permission denied/i);

    const apagar = banco.comAdmin(
      { usuarioId: randomUUID() },
      async (tx) => tx.$executeRaw`delete from organizacoes where id = ${ator.organizacaoId}::uuid`,
    );
    await expect(apagar).rejects.toThrow(/permission denied/i);

    const criarAdmin = banco.comAdmin({ usuarioId: randomUUID() }, async (tx) =>
      tx.usuario.createMany({
        data: [
          {
            id: randomUUID(),
            nome: 'A',
            email: `a-${randomUUID()}@t.local`,
            senhaHash: 'h',
            adminPlataforma: true,
          },
        ],
      }),
    );
    await expect(criarAdmin).rejects.toThrow(/row-level security/i);
  });
});

async function usuarioPorEmail(email: string): Promise<{ id: string }[]> {
  return banco.comContexto(
    SEM_CONTEXTO,
    async (tx) =>
      tx.$queryRaw<{ id: string }[]>`select id::text as id from auth_usuario_por_email(${email}::citext)`,
  );
}

async function sessaoPorToken(tokenHash: string): Promise<{ usuario_id: string }[]> {
  return banco.comContexto(
    SEM_CONTEXTO,
    async (tx) =>
      tx.$queryRaw<{ usuario_id: string }[]>`
      select usuario_id::text as usuario_id from auth_sessao_por_token(${tokenHash})`,
  );
}

describe('identidade: funções de autenticação (antes de existir app.usuario_id)', () => {
  it('auth_usuario_por_email acha o usuário sem contexto e sem diferença de caixa', async () => {
    const id = await criarUsuario();
    expect(await usuarioPorEmail(`U-${id}@Teste.Local`)).toEqual([{ id }]);
    expect(await usuarioPorEmail(`nao-existe-${id}@teste.local`)).toEqual([]);
  });

  it('auth_sessao_por_token devolve só sessão aberta, válida e de usuário ativo', async () => {
    const ativo = await criarUsuario();
    const valida = await criarSessao(ativo, null);
    expect(await sessaoPorToken(valida)).toEqual([{ usuario_id: ativo }]);

    const revogada = await criarSessao(ativo, null);
    await dono.query('update sessoes set revogada_em = now() where token_hash = $1', [revogada]);
    const vencida = await criarSessao(ativo, null, true);
    const deInativo = await criarSessao(await criarUsuario({ ativo: false }), null);

    expect(await sessaoPorToken(revogada)).toEqual([]);
    expect(await sessaoPorToken(vencida)).toEqual([]);
    expect(await sessaoPorToken(deInativo)).toEqual([]);
  });

  it('auth_token_senha_por_hash devolve só token não usado e dentro da validade', async () => {
    const usuario = await criarUsuario();
    const inserir = async (usado: boolean): Promise<string> => {
      const hash = `hash-${randomUUID()}`;
      await dono.query(
        `insert into tokens_senha (id, usuario_id, finalidade, token_hash, expira_em, usado_em)
         values ($1, $2, 'redefinir_senha', $3, now() + interval '1 hour', $4)`,
        [randomUUID(), usuario, hash, usado ? new Date() : null],
      );
      return hash;
    };
    const buscar = async (hash: string): Promise<unknown[]> =>
      banco.comContexto(
        SEM_CONTEXTO,
        async (tx) => tx.$queryRaw<unknown[]>`select usuario_id from auth_token_senha_por_hash(${hash})`,
      );
    expect(await buscar(await inserir(false))).toHaveLength(1);
    expect(await buscar(await inserir(true))).toHaveLength(0);
  });

  it('as funções SECURITY DEFINER (fora as de trigger, que não se chamam direto) não são executáveis por PUBLIC', async () => {
    const { rows } = await dono.query<{ nome: string; publico: boolean; app: boolean }>(
      `select p.proname as nome,
              has_function_privilege('public', p.oid, 'execute') as publico,
              has_function_privilege('zflow_app', p.oid, 'execute') as app
         from pg_proc p
        where p.prosecdef and p.pronamespace = 'public'::regnamespace
          and p.prorettype <> 'trigger'::regtype
        order by p.proname`,
    );
    expect(rows).toEqual(
      [
        'app_grupo_da_org', // migration plataforma_planos (S2.1)
        'app_mesmo_grupo',
        'app_usuario_no_grupo',
        'auth_sessao_por_token',
        'auth_token_senha_por_hash',
        'auth_usuario_por_email',
        'equipe_emails_convidados',
      ]
        .map((nome) => ({ nome, publico: false, app: true }))
        // migration titulos_protecoes (S4.2, D51): só os gatilhos (que rodam como o dono) a chamam.
        .concat([{ nome: 'titulo_aceita_edicao', publico: false, app: false }])
        // migration titulos_pagos_no_livro (S6.2b): idem, a versão por parcela e o critério de baixa.
        .concat([{ nome: 'titulo_aceita_parcelas', publico: false, app: false }])
        // migration titulos_anexos (S4.8, D58): idem, só os gatilhos de anexos e nota fiscal.
        .concat([{ nome: 'titulo_esta_cancelado', publico: false, app: false }])
        // migration aprovacoes_edicao_sensivel (S5.4b): idem, só os gatilhos da edição sensível.
        .concat([{ nome: 'titulo_sob_aprovacao', publico: false, app: false }])
        .concat([{ nome: 'titulo_tem_baixa', publico: false, app: false }]),
    );
  });
});

describe('identidade: caminhos de banco da autenticação (S1.3)', () => {
  it('login em comUsuario: conta a falha, cria a sessão com RETURNING e lê os vínculos', async () => {
    const ator = await novaEmpresaComUsuario();
    const resultado = await banco.comUsuario(ator.usuarioId, async (tx) => {
      await tx.usuario.update({ where: { id: ator.usuarioId }, data: { falhasLogin: { increment: 1 } } });
      const sessao = await tx.sessao.create({
        data: {
          id: randomUUID(),
          usuarioId: ator.usuarioId,
          tokenHash: `hash-${randomUUID()}`,
          organizacaoAtivaId: ator.organizacaoId,
          expiraEm: new Date(Date.now() + UMA_HORA_MS),
        },
      });
      const vinculos = await tx.organizacaoUsuario.findMany({
        where: { usuarioId: ator.usuarioId },
        select: { organizacao: { select: { id: true } } },
      });
      return { sessao: sessao.usuarioId, vinculos };
    });
    expect(resultado).toEqual({
      sessao: ator.usuarioId,
      vinculos: [{ organizacao: { id: ator.organizacaoId } }],
    });
  });

  it('comUsuario não cria sessão para outro usuário', async () => {
    const usuario = await criarUsuario();
    const outro = await criarUsuario();
    const criar = banco.comUsuario(usuario, async (tx) =>
      tx.sessao.createMany({
        data: [
          {
            id: randomUUID(),
            usuarioId: outro,
            tokenHash: `hash-${randomUUID()}`,
            expiraEm: new Date(Date.now() + UMA_HORA_MS),
          },
        ],
      }),
    );
    await expect(criar).rejects.toThrow(/row-level security/i);
  });

  it('a empresa revoga as sessões abertas nela (suspender vínculo), não as abertas em outra', async () => {
    const empresaA = await novaEmpresaComUsuario();
    const membro = await criarUsuario();
    await vincular(empresaA.organizacaoId, membro);
    const outraEmpresa = await criarEmpresa();
    await vincular(outraEmpresa, membro);
    await criarSessao(membro, empresaA.organizacaoId);
    await criarSessao(membro, outraEmpresa);

    const revogadas = await banco.comTenant(empresaA, async (tx) =>
      tx.sessao.updateMany({
        where: { usuarioId: membro, revogadaEm: null },
        data: { revogadaEm: new Date() },
      }),
    );
    expect(revogadas.count).toBe(1);
  });

  it('autocadastro em comTenant com ids novos: empresa pendente, usuário e vínculo de admin', async () => {
    const ator = { organizacaoId: randomUUID(), usuarioId: randomUUID() };
    const criado = await banco.comTenant(ator, async (tx) => {
      const usuario = await tx.usuario.create({
        data: { id: ator.usuarioId, nome: 'Dono', email: `d-${ator.usuarioId}@t.local`, senhaHash: 'h' },
      });
      const empresa = await tx.organizacao.create({
        data: {
          id: ator.organizacaoId,
          razaoSocial: 'Nova Ltda',
          nomeFantasia: 'Nova',
          documento: novoDocumento(),
          origemCadastro: 'auto',
        },
      });
      await tx.organizacaoUsuario.create({
        data: { id: randomUUID(), organizacaoId: empresa.id, usuarioId: usuario.id, papel: 'admin_empresa' },
      });
      return empresa.status;
    });
    expect(criado).toBe('pendente');

    const ativa = banco.comTenant({ organizacaoId: randomUUID(), usuarioId: randomUUID() }, async (tx) =>
      tx.organizacao.createMany({
        data: [
          {
            id: randomUUID(),
            razaoSocial: 'X',
            nomeFantasia: 'X',
            documento: novoDocumento(),
            origemCadastro: 'auto',
          },
        ],
      }),
    );
    await expect(ativa).rejects.toThrow(/row-level security/i);
  });

  it('convite em comTenant: cria usuário (sem RETURNING), vínculo convidado e token da empresa', async () => {
    const empresa = await novaEmpresaComUsuario();
    const convidado = randomUUID();
    const tokenHash = `hash-${randomUUID()}`;
    await banco.comTenant(empresa, async (tx) => {
      await tx.usuario.createMany({
        data: [
          {
            id: convidado,
            nome: 'Convidado',
            email: `c-${convidado}@t.local`,
            senhaHash: SENHA_INUTILIZAVEL,
          },
        ],
      });
      await tx.organizacaoUsuario.create({
        data: {
          id: randomUUID(),
          organizacaoId: empresa.organizacaoId,
          usuarioId: convidado,
          papel: 'operador',
          status: 'convidado',
        },
      });
      await tx.tokenSenha.create({
        data: {
          id: randomUUID(),
          usuarioId: convidado,
          organizacaoId: empresa.organizacaoId,
          finalidade: 'convite',
          tokenHash,
          expiraEm: new Date(Date.now() + UMA_HORA_MS),
        },
      });
    });

    const [token] = await banco.comContexto(
      SEM_CONTEXTO,
      async (tx) =>
        tx.$queryRaw<{ organizacao_id: string }[]>`
        select organizacao_id::text as organizacao_id from auth_token_senha_por_hash(${tokenHash})`,
    );
    expect(token).toEqual({ organizacao_id: empresa.organizacaoId });

    // Aceitar o convite: comTenant da empresa do convite, em nome do convidado.
    const aceito = await banco.comTenant(
      { organizacaoId: empresa.organizacaoId, usuarioId: convidado },
      async (tx) => ({
        token: await tx.tokenSenha.updateMany({
          where: { tokenHash, usadoEm: null },
          data: { usadoEm: new Date() },
        }),
        vinculo: await tx.organizacaoUsuario.updateMany({
          where: { organizacaoId: empresa.organizacaoId, usuarioId: convidado, status: 'convidado' },
          data: { status: 'ativo' },
        }),
      }),
    );
    expect(aceito).toEqual({ token: { count: 1 }, vinculo: { count: 1 } });
  });

  it('limpeza: só o sistema apaga sessão, e só a revogada ou vencida', async () => {
    const usuario = await criarUsuario();
    const aberta = await criarSessao(usuario, null);
    const revogada = await criarSessao(usuario, null);
    await dono.query('update sessoes set revogada_em = now() where token_hash = $1', [revogada]);
    const apagar = (hash: string) => async (tx: Tx) => tx.sessao.deleteMany({ where: { tokenHash: hash } });

    expect(await banco.comUsuario(usuario, apagar(revogada))).toEqual({ count: 0 });
    expect(await banco.comSistema(apagar(aberta))).toEqual({ count: 0 });
    expect(await banco.comSistema(apagar(revogada))).toEqual({ count: 1 });
  });
});

// ---------------------------------------------------------------------------
// Migration identidade_protecoes: correções das revisões de segurança e código
// ---------------------------------------------------------------------------

async function vinculoDe(
  organizacaoId: string,
  usuarioId: string,
): Promise<{ papel: string; status: string }> {
  const { rows } = await dono.query<{ papel: string; status: string }>(
    'select papel, status from organizacao_usuarios where organizacao_id = $1 and usuario_id = $2',
    [organizacaoId, usuarioId],
  );
  return rows[0] ?? { papel: '', status: '' };
}

describe('identidade_protecoes: o vínculo não se autopromove', () => {
  it('membro não se promove a admin_empresa (42501)', async () => {
    const ator = await novaEmpresaComUsuario();
    const promover = banco.comTenant(ator, async (tx) =>
      tx.organizacaoUsuario.updateMany({
        where: { usuarioId: ator.usuarioId },
        data: { papel: 'admin_empresa' },
      }),
    );
    await expect(promover).rejects.toThrow(/não altera o próprio vínculo/);
    expect(await vinculoDe(ator.organizacaoId, ator.usuarioId)).toEqual({
      papel: 'financeiro',
      status: 'ativo',
    });
  });

  it('membro não reativa o próprio vínculo suspenso (42501)', async () => {
    const ator = await novaEmpresaComUsuario();
    await dono.query(
      `update organizacao_usuarios set status = 'suspenso' where organizacao_id = $1 and usuario_id = $2`,
      [ator.organizacaoId, ator.usuarioId],
    );
    const reativar = banco.comTenant(ator, async (tx) =>
      tx.organizacaoUsuario.updateMany({ where: { usuarioId: ator.usuarioId }, data: { status: 'ativo' } }),
    );
    await expect(reativar).rejects.toThrow(/não altera o próprio vínculo/);
    expect((await vinculoDe(ator.organizacaoId, ator.usuarioId)).status).toBe('suspenso');
  });

  it('a empresa não cria vínculo ativo para usuário de outra empresa; convidado sim', async () => {
    const empresaA = await novaEmpresaComUsuario();
    const empresaB = await novaEmpresaComUsuario();
    const vinculo = (status: string) => async (tx: Tx) =>
      tx.organizacaoUsuario.createMany({
        data: [
          {
            id: randomUUID(),
            organizacaoId: empresaA.organizacaoId,
            usuarioId: empresaB.usuarioId,
            papel: 'leitura',
            status,
          },
        ],
      });
    await expect(banco.comTenant(empresaA, vinculo('ativo'))).rejects.toThrow(/vínculo novo nasce convidado/);
    expect(await banco.comTenant(empresaA, vinculo('convidado'))).toEqual({ count: 1 });
  });
});

describe('identidade_protecoes: sessões e tokens', () => {
  it('sessão revogada não volta, nem pelo dono', async () => {
    const usuario = await criarUsuario();
    const tokenHash = await criarSessao(usuario, null);
    await dono.query('update sessoes set revogada_em = now() where token_hash = $1', [tokenHash]);
    const reabrir = banco.comUsuario(usuario, async (tx) =>
      tx.sessao.updateMany({ where: { tokenHash }, data: { revogadaEm: null } }),
    );
    await expect(reabrir).rejects.toThrow(/sessão revogada não muda/);
  });

  it('a empresa não estende expira_em da sessão de um colega (só revoga)', async () => {
    const empresaA = await novaEmpresaComUsuario();
    const membro = await criarUsuario();
    await vincular(empresaA.organizacaoId, membro);
    const tokenHash = await criarSessao(membro, empresaA.organizacaoId);
    const estender = banco.comTenant(empresaA, async (tx) =>
      tx.sessao.updateMany({
        where: { tokenHash },
        data: { expiraEm: new Date(Date.now() + 10 * UMA_HORA_MS) },
      }),
    );
    await expect(estender).rejects.toThrow(/só o dono altera a sessão/);
  });

  it('sessão com organizacao_ativa_id sem vínculo ativo do usuário é recusada', async () => {
    const usuario = await criarUsuario();
    const semVinculo = await criarEmpresa();
    const suspensa = await criarEmpresa();
    await vincular(suspensa, usuario, 'suspenso');
    const criar = (organizacaoAtivaId: string) => async (tx: Tx) =>
      tx.sessao.createMany({
        data: [
          {
            id: randomUUID(),
            usuarioId: usuario,
            tokenHash: `hash-${randomUUID()}`,
            organizacaoAtivaId,
            expiraEm: new Date(Date.now() + UMA_HORA_MS),
          },
        ],
      });
    await expect(banco.comUsuario(usuario, criar(semVinculo))).rejects.toThrow(/row-level security/i);
    await expect(banco.comUsuario(usuario, criar(suspensa))).rejects.toThrow(/row-level security/i);
  });

  it('token usado não volta', async () => {
    const usuario = await criarUsuario();
    const tokenHash = `hash-${randomUUID()}`;
    await dono.query(
      `insert into tokens_senha (id, usuario_id, finalidade, token_hash, expira_em, usado_em)
       values ($1, $2, 'redefinir_senha', $3, now() + interval '1 hour', now())`,
      [randomUUID(), usuario, tokenHash],
    );
    const reabrir = banco.comUsuario(usuario, async (tx) =>
      tx.tokenSenha.updateMany({ where: { tokenHash }, data: { usadoEm: null } }),
    );
    await expect(reabrir).rejects.toThrow(/token usado não muda/);
  });

  it('auth_token_senha_por_hash não devolve token de usuário inativo', async () => {
    const inativo = await criarUsuario({ ativo: false });
    const tokenHash = `hash-${randomUUID()}`;
    await dono.query(
      `insert into tokens_senha (id, usuario_id, finalidade, token_hash, expira_em)
       values ($1, $2, 'redefinir_senha', $3, now() + interval '1 hour')`,
      [randomUUID(), inativo, tokenHash],
    );
    const achados = await banco.comContexto(
      SEM_CONTEXTO,
      async (tx) => tx.$queryRaw<unknown[]>`select id from auth_token_senha_por_hash(${tokenHash})`,
    );
    expect(achados).toEqual([]);
  });
});

describe('identidade_protecoes: usuários', () => {
  it('o usuário não se reativa nem se desativa; o admin sim', async () => {
    const usuario = await criarUsuario();
    const desativar = banco.comUsuario(usuario, async (tx) =>
      tx.usuario.update({ where: { id: usuario }, data: { ativo: false } }),
    );
    await expect(desativar).rejects.toThrow(/ativo só muda pela plataforma/);
    const peloAdmin = await banco.comAdmin({ usuarioId: randomUUID() }, async (tx) =>
      tx.usuario.update({ where: { id: usuario }, data: { ativo: false } }),
    );
    expect(peloAdmin.ativo).toBe(false);
  });

  it('a empresa só cria usuário zerado (sem e-mail verificado, sem login, ativo)', async () => {
    const ator = await novaEmpresaComUsuario();
    const novo = (dados: { emailVerificadoEm?: Date; ativo?: boolean }) => async (tx: Tx) =>
      tx.usuario.createMany({
        data: [
          {
            id: randomUUID(),
            nome: 'N',
            email: `n-${randomUUID()}@t.local`,
            senhaHash: SENHA_INUTILIZAVEL,
            ...dados,
          },
        ],
      });
    await expect(banco.comTenant(ator, novo({ emailVerificadoEm: new Date() }))).rejects.toThrow(
      /row-level security/i,
    );
    await expect(banco.comTenant(ator, novo({ ativo: false }))).rejects.toThrow(/row-level security/i);
    expect(await banco.comTenant(ator, novo({}))).toEqual({ count: 1 });
  });
});

describe('identidade_protecoes: grupo inativo e vínculo de grupo', () => {
  it('gestor de grupo inativo e gestor suspenso não leem as empresas do grupo', async () => {
    const { grupoId, titularId, outraId } = await novoGrupo();
    const gestor = await criarUsuario();
    await vincularAoGrupo(grupoId, gestor);
    const suspenso = await criarUsuario();
    await vincularAoGrupo(grupoId, suspenso, 'suspenso');
    const contarEmpresas = async (tx: Tx): Promise<number> =>
      tx.organizacao.count({ where: { id: { in: [titularId, outraId] } } });

    expect(await banco.comUsuario(gestor, contarEmpresas)).toBe(2);
    expect(await banco.comUsuario(suspenso, contarEmpresas)).toBe(0);
    await dono.query(`update grupos_economicos set status = 'inativo' where id = $1`, [grupoId]);
    expect(await banco.comUsuario(gestor, contarEmpresas)).toBe(0);
  });

  it('gestor do G1 vê 0 empresas, grupo e vínculos do G2, mesmo com o G2 no contexto', async () => {
    const g1 = await novoGrupo();
    const g2 = await novoGrupo();
    const gestor = await criarUsuario();
    await vincularAoGrupo(g1.grupoId, gestor);
    await vincularAoGrupo(g2.grupoId, await criarUsuario());

    for (const grupoId of [g1.grupoId, g2.grupoId]) {
      const contexto = {
        organizacaoId: null,
        usuarioId: gestor,
        sistema: false,
        grupoId,
        somenteLeitura: true,
      };
      const visto = await banco.comContexto(contexto, async (tx) => ({
        empresas: await tx.organizacao.count({ where: { id: { in: [g2.titularId, g2.outraId] } } }),
        grupo: await contarGrupo(g2.grupoId)(tx),
        vinculos: await tx.grupoUsuario.count({ where: { grupoId: g2.grupoId } }),
      }));
      expect(visto).toEqual({ empresas: 0, grupo: 0, vinculos: 0 });
    }
  });

  it('grupo inativo sem titular é aceito; grupo ativo sem titular é recusado', async () => {
    const inserir = async (status: string): Promise<unknown> =>
      dono.query(
        `insert into grupos_economicos (id, nome, titular_organizacao_id, status) values ($1, 'G', null, $2)`,
        [randomUUID(), status],
      );
    await expect(inserir('inativo')).resolves.toBeDefined();
    await expect(inserir('ativo')).rejects.toThrow(/grupos_economicos_titular_ck/);
  });

  it('app_mesmo_grupo é falso para a mesma empresa e com uma empresa não ativa', async () => {
    const { titularId, outraId } = await novoGrupo();
    const ator = await novaEmpresaComUsuario();
    const antes = await banco.comTenant(ator, async (tx) => mesmoGrupo(tx, titularId, outraId));
    await banco.comAdmin({ usuarioId: randomUUID() }, async (tx) =>
      tx.organizacao.update({ where: { id: outraId }, data: { status: 'suspensa' } }),
    );
    const resultado = await banco.comTenant(ator, async (tx) => ({
      mesma: await mesmoGrupo(tx, titularId, titularId),
      suspensa: await mesmoGrupo(tx, titularId, outraId),
    }));
    expect({ antes, ...resultado }).toEqual({ antes: true, mesma: false, suspensa: false });
  });
});

// ---------------------------------------------------------------------------
// Migration identidade_convite: convite, autocadastro e verificação de e-mail
// ---------------------------------------------------------------------------

/** Empresa com um admin (ator) e outro membro no status pedido. */
async function empresaComMembro(
  status: string,
): Promise<{ ator: { organizacaoId: string; usuarioId: string }; membro: string }> {
  const ator = await novaEmpresaComUsuario();
  const membro = await criarUsuario();
  await vincular(ator.organizacaoId, membro, status);
  return { ator, membro };
}

const mudarVinculo =
  (membro: string, data: { status?: string; papel?: string }) =>
  async (tx: Tx): Promise<{ count: number }> =>
    tx.organizacaoUsuario.updateMany({ where: { usuarioId: membro }, data });

describe('identidade_convite: o convite só é aceito pelo convidado', () => {
  it('a empresa não passa o convidado para ativo (42501)', async () => {
    const { ator, membro } = await empresaComMembro('convidado');
    await expect(banco.comTenant(ator, mudarVinculo(membro, { status: 'ativo' }))).rejects.toThrow(
      /só o convidado aceita/,
    );
    expect((await vinculoDe(ator.organizacaoId, membro)).status).toBe('convidado');
  });

  it('a empresa não volta um vínculo para convidado (42501)', async () => {
    const { ator, membro } = await empresaComMembro('ativo');
    await expect(banco.comTenant(ator, mudarVinculo(membro, { status: 'convidado' }))).rejects.toThrow(
      /não volta a convidado/,
    );
  });

  it('o admin da empresa altera o papel, suspende e reativa outro membro', async () => {
    const { ator, membro } = await empresaComMembro('ativo');
    expect(await banco.comTenant(ator, mudarVinculo(membro, { papel: 'aprovador' }))).toEqual({ count: 1 });
    expect(await banco.comTenant(ator, mudarVinculo(membro, { status: 'suspenso' }))).toEqual({ count: 1 });
    expect(await banco.comTenant(ator, mudarVinculo(membro, { status: 'ativo' }))).toEqual({ count: 1 });
    expect(await vinculoDe(ator.organizacaoId, membro)).toEqual({ papel: 'aprovador', status: 'ativo' });
  });

  it('vínculo suspenso não dá leitura da empresa (comUsuario)', async () => {
    const { ator, membro } = await empresaComMembro('suspenso');
    expect(await banco.comUsuario(membro, contarOrganizacao(ator.organizacaoId))).toBe(0);
  });
});

describe('identidade_convite: sessão do próprio usuário', () => {
  it('o dono faz logout em comUsuario', async () => {
    const ator = await novaEmpresaComUsuario();
    const tokenHash = await criarSessao(ator.usuarioId, ator.organizacaoId);
    const saiu = await banco.comUsuario(ator.usuarioId, async (tx) =>
      tx.sessao.updateMany({ where: { tokenHash, revogadaEm: null }, data: { revogadaEm: new Date() } }),
    );
    expect(saiu).toEqual({ count: 1 });
  });

  it('o dono troca a empresa ativa para uma em que tem vínculo ativo', async () => {
    const ator = await novaEmpresaComUsuario();
    const outra = await criarEmpresa();
    await vincular(outra, ator.usuarioId);
    const tokenHash = await criarSessao(ator.usuarioId, ator.organizacaoId);
    const trocou = await banco.comUsuario(ator.usuarioId, async (tx) =>
      tx.sessao.updateMany({ where: { tokenHash }, data: { organizacaoAtivaId: outra } }),
    );
    expect(trocou).toEqual({ count: 1 });
  });
});

describe('identidade_convite: pré-sequestro de conta e autocadastro', () => {
  it('a empresa não cria usuário com senha utilizável; com o marcador, sim', async () => {
    const ator = await novaEmpresaComUsuario();
    const criar = (senhaHash: string) => async (tx: Tx) =>
      tx.usuario.createMany({
        data: [{ id: randomUUID(), nome: 'N', email: `n-${randomUUID()}@t.local`, senhaHash }],
      });
    await expect(banco.comTenant(ator, criar('$argon2id$v=19$m=19456,t=2,p=1$x$y'))).rejects.toThrow(
      /row-level security/i,
    );
    expect(await banco.comTenant(ator, criar(SENHA_INUTILIZAVEL))).toEqual({ count: 1 });
  });

  it('a empresa não troca a senha de um colega (a política alterar é só do próprio)', async () => {
    const { ator, membro } = await empresaComMembro('ativo');
    const trocar = await banco.comTenant(ator, async (tx) =>
      tx.usuario.updateMany({ where: { id: membro }, data: { senhaHash: 'trocada' } }),
    );
    expect(trocar).toEqual({ count: 0 });
  });

  it('autocadastro numa empresa existente ou que já tem vínculo é recusado', async () => {
    const autocadastro = (organizacaoId: string) => async (): Promise<unknown> => {
      const usuarioId = await criarUsuario();
      return banco.comTenant({ organizacaoId, usuarioId }, async (tx) =>
        tx.organizacaoUsuario.createMany({
          data: [{ id: randomUUID(), organizacaoId, usuarioId, papel: 'admin_empresa' }],
        }),
      );
    };
    const ativa = await criarEmpresa();
    await expect(autocadastro(ativa)()).rejects.toThrow(/só no autocadastro/);

    const pendente = randomUUID();
    await dono.query(
      `insert into organizacoes (id, razao_social, nome_fantasia, documento, status, origem_cadastro)
       values ($1, 'P Ltda', 'P', $2, 'pendente', 'auto')`,
      [pendente, novoDocumento()],
    );
    await vincular(pendente, await criarUsuario());
    await expect(autocadastro(pendente)()).rejects.toThrow(/só no autocadastro/);
  });

  it('o usuário do autocadastro nasce zerado (sem e-mail verificado)', async () => {
    const ator = { organizacaoId: randomUUID(), usuarioId: randomUUID() };
    const criar = banco.comTenant(ator, async (tx) =>
      tx.usuario.createMany({
        data: [
          {
            id: ator.usuarioId,
            nome: 'D',
            email: `d-${ator.usuarioId}@t.local`,
            senhaHash: 'h',
            emailVerificadoEm: new Date(),
          },
        ],
      }),
    );
    await expect(criar).rejects.toThrow(/row-level security/i);
  });
});

describe('identidade_convite: verificação de e-mail', () => {
  const verificadoEm = async (id: string): Promise<Date | null> => {
    const { rows } = await dono.query<{ v: Date | null }>(
      'select email_verificado_em as v from usuarios where id = $1',
      [id],
    );
    return rows[0]?.v ?? null;
  };

  it('o usuário não se marca como verificado sem consumir um token', async () => {
    const usuario = await criarUsuario();
    const marcar = banco.comUsuario(usuario, async (tx) =>
      tx.usuario.update({ where: { id: usuario }, data: { emailVerificadoEm: new Date() } }),
    );
    await expect(marcar).rejects.toThrow(/só é verificado consumindo o token/);
    expect(await verificadoEm(usuario)).toBeNull();
  });

  it('consumindo o token na mesma transação, verifica; trocar o e-mail zera a verificação', async () => {
    const usuario = await criarUsuario();
    const tokenHash = `hash-${randomUUID()}`;
    await dono.query(
      `insert into tokens_senha (id, usuario_id, finalidade, token_hash, expira_em)
       values ($1, $2, 'verificar_email', $3, now() + interval '1 hour')`,
      [randomUUID(), usuario, tokenHash],
    );
    await banco.comUsuario(usuario, async (tx) => {
      await tx.tokenSenha.updateMany({ where: { tokenHash, usadoEm: null }, data: { usadoEm: new Date() } });
      await tx.usuario.update({ where: { id: usuario }, data: { emailVerificadoEm: new Date() } });
    });
    expect(await verificadoEm(usuario)).not.toBeNull();

    await banco.comUsuario(usuario, async (tx) =>
      tx.usuario.update({ where: { id: usuario }, data: { email: `novo-${usuario}@t.local` } }),
    );
    expect(await verificadoEm(usuario)).toBeNull();
  });
});
