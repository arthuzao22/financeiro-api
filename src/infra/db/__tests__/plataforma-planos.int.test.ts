// S2.1 · migration 03 plataforma_planos (docs/04 P08, D16, D33): titular único e vigências sem
// sobreposição por titular (exclusion constraint); catálogo de módulos nos CHECKs; RLS de planos,
// assinaturas, faturas, notificações e arquivos; GRANTs sem DELETE.
import { randomInt, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { Banco, type ContextoBanco, type Tx } from '../banco.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');
/** Dono do schema: ignora o RLS (sem FORCE). Só para preparar linhas e provar CHECKs e constraints. */
const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });

afterAll(async () => {
  await banco.encerrar();
  await dono.end();
});

const SEM_CONTEXTO = { organizacaoId: null, usuarioId: null, sistema: false };
const SEM_FIM = null;

function novoDocumento(): string {
  return Array.from({ length: 14 }, () => randomInt(10).toString()).join('');
}

async function criarUsuario(): Promise<string> {
  const id = randomUUID();
  await dono.query(`insert into usuarios (id, nome, email, senha_hash) values ($1, 'Teste', $2, 'hash')`, [
    id,
    `u-${id}@teste.local`,
  ]);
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

/** Vínculo ativo: o trigger de proteção do vínculo exige contexto de sistema. */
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

async function novaEmpresaComUsuario(grupoId: string | null = null): Promise<{
  organizacaoId: string;
  usuarioId: string;
}> {
  const organizacaoId = await criarEmpresa(grupoId);
  const usuarioId = await criarUsuario();
  await vincular(organizacaoId, usuarioId);
  return { organizacaoId, usuarioId };
}

/** Grupo ativo com a titular e mais uma empresa (FK da titular adiável até o COMMIT). */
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

async function vincularAoGrupo(grupoId: string, usuarioId: string): Promise<void> {
  await dono.query(`insert into grupo_usuarios (id, grupo_id, usuario_id) values ($1, $2, $3)`, [
    randomUUID(),
    grupoId,
    usuarioId,
  ]);
}

async function criarPlano(): Promise<string> {
  const id = randomUUID();
  await dono.query(
    `insert into planos (id, codigo, nome, mensalidade) values ($1, $2, 'Essencial', '199.90')`,
    [id, `essencial-${id}`],
  );
  return id;
}

interface Titular {
  readonly organizacaoId?: string | null;
  readonly grupoId?: string | null;
}

/** Assinatura pelo dono (constraints valem para ele). `ate` nulo = sem fim. */
async function inserirAssinatura(titular: Titular, de: string, ate: string | null): Promise<string> {
  const id = randomUUID();
  await dono.query(
    `insert into assinaturas_plataforma
       (id, organizacao_id, grupo_id, plano_id, mensalidade, vigente_de, vigente_ate, criada_por)
     values ($1, $2, $3, $4, '150.00', $5, $6, $7)`,
    [
      id,
      titular.organizacaoId ?? null,
      titular.grupoId ?? null,
      await criarPlano(),
      de,
      ate,
      await criarUsuario(),
    ],
  );
  return id;
}

async function inserirFatura(titular: Titular, competencia = '2027-01-01'): Promise<string> {
  const id = randomUUID();
  await dono.query(
    `insert into faturas_plataforma (id, organizacao_id, grupo_id, competencia, total, vencimento)
     values ($1, $2, $3, $4, '150.00', '2027-01-10')`,
    [id, titular.organizacaoId ?? null, titular.grupoId ?? null, competencia],
  );
  return id;
}

const contarAssinatura = (id: string) => async (tx: Tx) => tx.assinaturaPlataforma.count({ where: { id } });
const contarFatura = (id: string) => async (tx: Tx) => tx.faturaPlataforma.count({ where: { id } });

describe('plataforma_planos: vigência da assinatura (D16)', () => {
  it('recusa duas vigências sobrepostas da mesma empresa (inclusive no dia da virada)', async () => {
    const empresa = await criarEmpresa();
    await inserirAssinatura({ organizacaoId: empresa }, '2027-01-01', '2027-06-30');
    await expect(inserirAssinatura({ organizacaoId: empresa }, '2027-06-30', SEM_FIM)).rejects.toThrow(
      /assinaturas_plataforma_vigencia_org_ex/,
    );
    await expect(inserirAssinatura({ organizacaoId: empresa }, '2026-01-01', SEM_FIM)).rejects.toThrow(
      /assinaturas_plataforma_vigencia_org_ex/,
    );
    await expect(inserirAssinatura({ organizacaoId: empresa }, '2027-07-01', SEM_FIM)).resolves.toBeTypeOf(
      'string',
    );
  });

  it('recusa duas vigências sobrepostas do mesmo grupo', async () => {
    const { grupoId } = await novoGrupo();
    await inserirAssinatura({ grupoId }, '2027-01-01', SEM_FIM);
    await expect(inserirAssinatura({ grupoId }, '2028-01-01', '2028-12-31')).rejects.toThrow(
      /assinaturas_plataforma_vigencia_grupo_ex/,
    );
  });

  it('a mudança de vigente_ate também não pode sobrepor a vigência seguinte', async () => {
    const empresa = await criarEmpresa();
    const primeira = await inserirAssinatura({ organizacaoId: empresa }, '2027-01-01', '2027-01-31');
    await inserirAssinatura({ organizacaoId: empresa }, '2027-02-01', SEM_FIM);
    await expect(
      dono.query(`update assinaturas_plataforma set vigente_ate = null where id = $1`, [primeira]),
    ).rejects.toThrow(/assinaturas_plataforma_vigencia_org_ex/);
  });

  it('aceita vigências sobrepostas de titulares diferentes (empresas distintas; grupo e empresa)', async () => {
    const empresaA = await criarEmpresa();
    const empresaB = await criarEmpresa();
    const { grupoId, titularId } = await novoGrupo();
    await inserirAssinatura({ organizacaoId: empresaA }, '2027-01-01', SEM_FIM);
    await expect(inserirAssinatura({ organizacaoId: empresaB }, '2027-01-01', SEM_FIM)).resolves.toBeTypeOf(
      'string',
    );
    await inserirAssinatura({ grupoId }, '2027-01-01', SEM_FIM);
    // RN-23/P-16 (grupo e empresa ao mesmo tempo) fica na aplicação (S2.2/S2.6), não no banco.
    await expect(inserirAssinatura({ organizacaoId: titularId }, '2027-01-01', SEM_FIM)).resolves.toBeTypeOf(
      'string',
    );
  });

  it('recusa vigente_ate antes de vigente_de', async () => {
    const empresa = await criarEmpresa();
    await expect(inserirAssinatura({ organizacaoId: empresa }, '2027-02-01', '2027-01-31')).rejects.toThrow(
      /assinaturas_plataforma_vigencia_ck/,
    );
  });
});

describe('plataforma_planos: titular e CHECKs', () => {
  it('assinatura sem titular ou com os dois é recusada', async () => {
    const { grupoId, titularId } = await novoGrupo();
    await expect(inserirAssinatura({}, '2027-01-01', SEM_FIM)).rejects.toThrow(
      /assinaturas_plataforma_titular_ck/,
    );
    await expect(
      inserirAssinatura({ organizacaoId: titularId, grupoId }, '2027-01-01', SEM_FIM),
    ).rejects.toThrow(/assinaturas_plataforma_titular_ck/);
  });

  it('fatura sem titular ou com os dois é recusada', async () => {
    const { grupoId, titularId } = await novoGrupo();
    await expect(inserirFatura({})).rejects.toThrow(/faturas_plataforma_titular_ck/);
    await expect(inserirFatura({ organizacaoId: titularId, grupoId })).rejects.toThrow(
      /faturas_plataforma_titular_ck/,
    );
  });

  it('módulo fora do catálogo é recusado no plano e em modulos_extra; os 13 códigos (D33) passam', async () => {
    const planoId = await criarPlano();
    const inserirModulo = async (modulo: string): Promise<pg.QueryResult> =>
      dono.query(`insert into plano_modulos (plano_id, modulo) values ($1, $2)`, [planoId, modulo]);
    await expect(inserirModulo('inexistente')).rejects.toThrow(/plano_modulos_modulo_ck/);
    const codigos = [
      'nucleo',
      'contas_a_pagar',
      'contas_a_receber',
      'bancario',
      'fluxo_de_caixa',
      'dre',
      'grupos',
    ];
    const mais = ['aprovacoes', 'relatorios', 'auditoria', 'fiscal', 'assinaturas', 'cobranca'];
    for (const codigo of [...codigos, ...mais]) await inserirModulo(codigo);

    const assinatura = await inserirAssinatura(
      { organizacaoId: await criarEmpresa() },
      '2027-01-01',
      SEM_FIM,
    );
    const extras = async (lista: string[] | null): Promise<pg.QueryResult> =>
      dono.query(`update assinaturas_plataforma set modulos_extra = $2 where id = $1`, [assinatura, lista]);
    await expect(extras(['dre', 'inexistente'])).rejects.toThrow(/assinaturas_plataforma_modulos_extra_ck/);
    await expect(extras(null)).rejects.toThrow(/assinaturas_plataforma_modulos_extra_ck/);
    await expect(extras(['dre', 'cobranca'])).resolves.toBeDefined();
  });

  it('dia de vencimento só de 1 a 28 e mensalidade nunca negativa', async () => {
    const assinatura = await inserirAssinatura(
      { organizacaoId: await criarEmpresa() },
      '2027-01-01',
      SEM_FIM,
    );
    const alterar = async (coluna: string, valor: string): Promise<pg.QueryResult> =>
      dono.query(`update assinaturas_plataforma set ${coluna} = $2 where id = $1`, [assinatura, valor]);
    await expect(alterar('dia_vencimento', '29')).rejects.toThrow(/assinaturas_plataforma_dia_vencimento_ck/);
    await expect(alterar('dia_vencimento', '0')).rejects.toThrow(/assinaturas_plataforma_dia_vencimento_ck/);
    await expect(alterar('mensalidade', '-0.01')).rejects.toThrow(/assinaturas_plataforma_mensalidade_ck/);
  });

  it('fatura: número P-<n>, competência no dia 1 e uma viva por titular e mês (cancelada libera)', async () => {
    const empresa = await criarEmpresa();
    const id = await inserirFatura({ organizacaoId: empresa }, '2027-03-01');
    const { rows } = await dono.query<{ numero: string }>(
      `select numero from faturas_plataforma where id = $1`,
      [id],
    );
    expect(rows[0]?.numero).toMatch(/^P-\d+$/);
    await expect(inserirFatura({ organizacaoId: empresa }, '2027-03-15')).rejects.toThrow(
      /faturas_plataforma_competencia_ck/,
    );
    await expect(inserirFatura({ organizacaoId: empresa }, '2027-03-01')).rejects.toThrow(
      /faturas_plataforma_org_competencia_uk/,
    );
    await dono.query(
      `update faturas_plataforma set status = 'cancelada', cancelada_em = now() where id = $1`,
      [id],
    );
    await expect(inserirFatura({ organizacaoId: empresa }, '2027-03-01')).resolves.toBeTypeOf('string');
  });
});

describe('plataforma_planos: escrita só da plataforma', () => {
  it('sem contexto, planos, módulos, assinaturas, faturas, notificações e arquivos devolvem 0 linhas', async () => {
    const empresa = await criarEmpresa();
    const assinatura = await inserirAssinatura({ organizacaoId: empresa }, '2027-01-01', SEM_FIM);
    const fatura = await inserirFatura({ organizacaoId: empresa });
    const vistos = await banco.comContexto(SEM_CONTEXTO, async (tx) => ({
      planos: await tx.plano.count(),
      modulos: await tx.planoModulo.count(),
      assinatura: await contarAssinatura(assinatura)(tx),
      fatura: await contarFatura(fatura)(tx),
      notificacoes: await tx.notificacao.count(),
      arquivos: await tx.arquivo.count(),
    }));
    expect(vistos).toEqual({ planos: 0, modulos: 0, assinatura: 0, fatura: 0, notificacoes: 0, arquivos: 0 });
  });

  it('empresa lê os planos, mas não cria plano, módulo, assinatura nem fatura (nem para si)', async () => {
    const ator = await novaEmpresaComUsuario();
    const planoId = await criarPlano();
    expect(await banco.comTenant(ator, async (tx) => tx.plano.count({ where: { id: planoId } }))).toBe(1);

    const tentativas: ((tx: Tx) => Promise<unknown>)[] = [
      async (tx) =>
        tx.plano.createMany({
          data: [{ id: randomUUID(), codigo: randomUUID(), nome: 'X', mensalidade: '1.00' }],
        }),
      async (tx) => tx.planoModulo.createMany({ data: [{ planoId, modulo: 'dre' }] }),
      async (tx) =>
        tx.assinaturaPlataforma.createMany({
          data: [
            {
              id: randomUUID(),
              organizacaoId: ator.organizacaoId,
              planoId,
              mensalidade: '0.00',
              vigenteDe: new Date('2027-01-01'),
              criadaPor: ator.usuarioId,
            },
          ],
        }),
      async (tx) =>
        tx.faturaPlataforma.createMany({
          data: [
            {
              id: randomUUID(),
              organizacaoId: ator.organizacaoId,
              competencia: new Date('2027-01-01'),
              total: '0.00',
              vencimento: new Date('2027-01-10'),
            },
          ],
        }),
    ];
    for (const tentativa of tentativas) {
      await expect(banco.comTenant(ator, tentativa)).rejects.toThrow(/row-level security/i);
    }
  });

  it('empresa não altera a própria assinatura, a própria fatura nem plano (0 linhas)', async () => {
    const ator = await novaEmpresaComUsuario();
    const assinatura = await inserirAssinatura({ organizacaoId: ator.organizacaoId }, '2027-01-01', SEM_FIM);
    const fatura = await inserirFatura({ organizacaoId: ator.organizacaoId });
    const planoId = await criarPlano();
    await dono.query(`insert into plano_modulos (plano_id, modulo) values ($1, 'dre')`, [planoId]);
    const alterados = await banco.comTenant(ator, async (tx) => ({
      assinatura: (
        await tx.assinaturaPlataforma.updateMany({ where: { id: assinatura }, data: { mensalidade: '0.00' } })
      ).count,
      fatura: (await tx.faturaPlataforma.updateMany({ where: { id: fatura }, data: { total: '0.00' } }))
        .count,
      plano: (await tx.plano.updateMany({ where: { id: planoId }, data: { mensalidade: '0.00' } })).count,
      modulo: (await tx.planoModulo.deleteMany({ where: { planoId } })).count,
    }));
    expect(alterados).toEqual({ assinatura: 0, fatura: 0, plano: 0, modulo: 0 });
  });

  it('admin da plataforma cria plano, módulo e assinatura e altera a fatura', async () => {
    const admin = { usuarioId: await criarUsuario() };
    const empresa = await criarEmpresa();
    const planoId = randomUUID();
    const fatura = await inserirFatura({ organizacaoId: empresa });
    const resultado = await banco.comAdmin(admin, async (tx) => {
      await tx.plano.create({
        data: { id: planoId, codigo: planoId, nome: 'Gestão', mensalidade: '399.90' },
      });
      await tx.planoModulo.create({ data: { planoId, modulo: 'bancario' } });
      await tx.assinaturaPlataforma.create({
        data: {
          id: randomUUID(),
          organizacaoId: empresa,
          planoId,
          mensalidade: '350.00',
          modulosExtra: ['cobranca'],
          vigenteDe: new Date('2027-01-01'),
          criadaPor: admin.usuarioId,
        },
      });
      return (await tx.faturaPlataforma.updateMany({ where: { id: fatura }, data: { status: 'vencida' } }))
        .count;
    });
    expect(resultado).toBe(1);
  });
});

describe('plataforma_planos: leitura por empresa e grupo', () => {
  it('a empresa A não lê a assinatura nem a fatura da B; cada uma lê as próprias', async () => {
    const empresaA = await novaEmpresaComUsuario();
    const empresaB = await novaEmpresaComUsuario();
    const assinaturaB = await inserirAssinatura(
      { organizacaoId: empresaB.organizacaoId },
      '2027-01-01',
      SEM_FIM,
    );
    const faturaB = await inserirFatura({ organizacaoId: empresaB.organizacaoId });

    const vistoPorA = await banco.comTenant(empresaA, async (tx) => ({
      assinatura: await contarAssinatura(assinaturaB)(tx),
      fatura: await contarFatura(faturaB)(tx),
    }));
    expect(vistoPorA).toEqual({ assinatura: 0, fatura: 0 });
    const vistoPorB = await banco.comTenant(empresaB, async (tx) => ({
      assinatura: await contarAssinatura(assinaturaB)(tx),
      fatura: await contarFatura(faturaB)(tx),
    }));
    expect(vistoPorB).toEqual({ assinatura: 1, fatura: 1 });
  });

  it('empresa membro lê a assinatura do grupo; empresa fora do grupo não', async () => {
    const { grupoId, outraId } = await novoGrupo();
    const membro = await criarUsuario();
    await vincular(outraId, membro);
    const fora = await novaEmpresaComUsuario();
    const assinaturaGrupo = await inserirAssinatura({ grupoId }, '2027-01-01', SEM_FIM);

    const peloMembro = await banco.comTenant(
      { organizacaoId: outraId, usuarioId: membro },
      contarAssinatura(assinaturaGrupo),
    );
    expect(peloMembro).toBe(1);
    expect(await banco.comTenant(fora, contarAssinatura(assinaturaGrupo))).toBe(0);
  });

  it('grupo inativo: a empresa que ficou com o grupo_id não lê mais a assinatura dele', async () => {
    const { grupoId, outraId } = await novoGrupo();
    const membro = await criarUsuario();
    await vincular(outraId, membro);
    const assinaturaGrupo = await inserirAssinatura({ grupoId }, '2027-01-01', SEM_FIM);
    await dono.query(`update grupos_economicos set status = 'inativo' where id = $1`, [grupoId]);
    const visto = await banco.comTenant(
      { organizacaoId: outraId, usuarioId: membro },
      contarAssinatura(assinaturaGrupo),
    );
    expect(visto).toBe(0);
  });

  it('fatura do grupo: só o gestor ativo do grupo lê; empresa membro e usuário sem vínculo, não', async () => {
    const { grupoId, titularId } = await novoGrupo();
    const usuarioDaTitular = await criarUsuario();
    await vincular(titularId, usuarioDaTitular);
    const gestor = await criarUsuario();
    await vincularAoGrupo(grupoId, gestor);
    const faturaGrupo = await inserirFatura({ grupoId });

    const pelaTitular = await banco.comTenant(
      { organizacaoId: titularId, usuarioId: usuarioDaTitular },
      contarFatura(faturaGrupo),
    );
    expect(pelaTitular).toBe(0);
    const consolidado = (usuarioId: string): ContextoBanco => ({
      ...SEM_CONTEXTO,
      usuarioId,
      grupoId,
      somenteLeitura: true,
    });
    expect(await banco.comContexto(consolidado(gestor), contarFatura(faturaGrupo))).toBe(1);
    expect(await banco.comContexto(consolidado(usuarioDaTitular), contarFatura(faturaGrupo))).toBe(0);
  });
});

describe('plataforma_planos: notificações', () => {
  async function notificar(usuarioId: string, organizacaoId: string | null): Promise<string> {
    const id = randomUUID();
    await dono.query(
      `insert into notificacoes (id, organizacao_id, usuario_id, tipo, titulo) values ($1, $2, $3, 'teste', 'Olá')`,
      [id, organizacaoId, usuarioId],
    );
    return id;
  }

  it('o usuário lê só as dele, da empresa ativa ou sem empresa; colega e outra empresa não', async () => {
    const empresaA = await novaEmpresaComUsuario();
    const empresaB = await criarEmpresa();
    await vincular(empresaB, empresaA.usuarioId);
    const colega = await criarUsuario();
    await vincular(empresaA.organizacaoId, colega);
    const naA = await notificar(empresaA.usuarioId, empresaA.organizacaoId);
    const naB = await notificar(empresaA.usuarioId, empresaB);
    const semEmpresa = await notificar(empresaA.usuarioId, null);
    const ids = [naA, naB, semEmpresa];

    const doDono = await banco.comTenant(empresaA, async (tx) =>
      tx.notificacao.findMany({ where: { id: { in: ids } }, select: { id: true } }),
    );
    expect(doDono.map((n) => n.id).sort()).toEqual([naA, semEmpresa].sort());
    const doColega = await banco.comTenant(
      { organizacaoId: empresaA.organizacaoId, usuarioId: colega },
      async (tx) => tx.notificacao.count({ where: { id: { in: ids } } }),
    );
    expect(doColega).toBe(0);
  });

  it('a notificação com empresa exige vínculo do usuário com ela (FK composta)', async () => {
    const empresa = await criarEmpresa();
    await expect(notificar(await criarUsuario(), empresa)).rejects.toThrow(/notificacoes_vinculo_fk/);
  });

  it('só o sistema cria; o usuário só marca como lida', async () => {
    const ator = await novaEmpresaComUsuario();
    const nova = {
      id: randomUUID(),
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      tipo: 't',
      titulo: 'T',
    };
    await expect(
      banco.comTenant(ator, async (tx) => tx.notificacao.createMany({ data: [nova] })),
    ).rejects.toThrow(/row-level security/i);
    await banco.comSistema(async (tx) => tx.notificacao.createMany({ data: [nova] }));

    // Um minuto atrás: o relógio do banco pode estar um pouco atrás do da máquina do teste.
    const lidaEm = new Date(Date.now() - 60_000);
    const lidas = await banco.comTenant(ator, async (tx) =>
      tx.notificacao.updateMany({ where: { id: nova.id }, data: { lidaEm } }),
    );
    expect(lidas.count).toBe(1);
    const reescrever = banco.comTenant(ator, async (tx) =>
      tx.notificacao.updateMany({ where: { id: nova.id }, data: { titulo: 'Outro' } }),
    );
    await expect(reescrever).rejects.toThrow(/permission denied/i);
  });
});

interface NovoArquivo {
  readonly id: string;
  readonly organizacaoId: string;
  readonly chaveStorage: string;
  readonly mime: string;
  readonly tamanhoBytes: bigint;
  readonly categoria: string;
  readonly enviadoPor: string | null;
}

describe('plataforma_planos: arquivos', () => {
  const arquivo = (organizacaoId: string, enviadoPor: string): NovoArquivo => ({
    id: randomUUID(),
    organizacaoId,
    chaveStorage: `org/${organizacaoId}/teste/${randomUUID()}.pdf`,
    mime: 'application/pdf',
    tamanhoBytes: 10n,
    categoria: 'anexo_titulo',
    enviadoPor,
  });

  it('a empresa grava e lê os próprios arquivos; a B não lê os da A nem grava na A', async () => {
    const empresaA = await novaEmpresaComUsuario();
    const empresaB = await novaEmpresaComUsuario();
    const doA = arquivo(empresaA.organizacaoId, empresaA.usuarioId);
    await banco.comTenant(empresaA, async (tx) => tx.arquivo.createMany({ data: [doA] }));

    expect(await banco.comTenant(empresaA, async (tx) => tx.arquivo.count({ where: { id: doA.id } }))).toBe(
      1,
    );
    expect(await banco.comTenant(empresaB, async (tx) => tx.arquivo.count({ where: { id: doA.id } }))).toBe(
      0,
    );
    const naA = banco.comTenant(empresaB, async (tx) =>
      tx.arquivo.createMany({ data: [arquivo(empresaA.organizacaoId, empresaB.usuarioId)] }),
    );
    await expect(naA).rejects.toThrow(/row-level security/i);
  });

  it('a empresa não grava arquivo em nome de outro usuário, nem em somente leitura', async () => {
    const ator = await novaEmpresaComUsuario();
    const outro = await criarUsuario();
    const forjado = banco.comTenant(ator, async (tx) =>
      tx.arquivo.createMany({ data: [arquivo(ator.organizacaoId, outro)] }),
    );
    await expect(forjado).rejects.toThrow(/row-level security/i);
    const leitura = { ...ator, sistema: false, somenteLeitura: true };
    const emLeitura = banco.comContexto(leitura, async (tx) =>
      tx.arquivo.createMany({ data: [arquivo(ator.organizacaoId, ator.usuarioId)] }),
    );
    await expect(emLeitura).rejects.toThrow(/row-level security/i);
  });

  it('categoria fora da lista e tamanho zero são recusados', async () => {
    const ator = await novaEmpresaComUsuario();
    const invalido = { ...arquivo(ator.organizacaoId, ator.usuarioId), categoria: 'foto' };
    await expect(
      banco.comTenant(ator, async (tx) => tx.arquivo.createMany({ data: [invalido] })),
    ).rejects.toThrow();
    const vazio = { ...arquivo(ator.organizacaoId, ator.usuarioId), tamanhoBytes: 0n };
    await expect(
      banco.comTenant(ator, async (tx) => tx.arquivo.createMany({ data: [vazio] })),
    ).rejects.toThrow();
  });
});

describe('plataforma_planos: GRANTs', () => {
  it('zflow_app sem DELETE, salvo plano_modulos (só a plataforma, pela política)', async () => {
    const { rows } = await dono.query<{ tabela: string; apaga: boolean; trunca: boolean }>(
      `select t as tabela,
              has_table_privilege('zflow_app', t, 'DELETE') as apaga,
              has_table_privilege('zflow_app', t, 'TRUNCATE') as trunca
         from unnest(array['planos', 'plano_modulos', 'assinaturas_plataforma', 'faturas_plataforma',
                           'notificacoes', 'arquivos']) as t`,
    );
    const apaga = Object.fromEntries(rows.map((r) => [r.tabela, r.apaga]));
    expect(apaga).toEqual({
      planos: false,
      plano_modulos: true,
      assinaturas_plataforma: false,
      faturas_plataforma: false,
      notificacoes: false,
      arquivos: false,
    });
    expect(rows.every((r) => !r.trunca)).toBe(true);
  });

  it('nem o admin apaga assinatura ou fatura (permission denied); titular e número não mudam', async () => {
    const admin = { usuarioId: await criarUsuario() };
    const empresa = await criarEmpresa();
    const assinatura = await inserirAssinatura({ organizacaoId: empresa }, '2027-01-01', SEM_FIM);
    const fatura = await inserirFatura({ organizacaoId: empresa });
    const tentativas: ((tx: Tx) => Promise<unknown>)[] = [
      async (tx) => tx.assinaturaPlataforma.deleteMany({ where: { id: assinatura } }),
      async (tx) => tx.faturaPlataforma.deleteMany({ where: { id: fatura } }),
      async (tx) =>
        tx.assinaturaPlataforma.updateMany({ where: { id: assinatura }, data: { organizacaoId: null } }),
      async (tx) => tx.faturaPlataforma.updateMany({ where: { id: fatura }, data: { numero: 'P-0' } }),
    ];
    for (const tentativa of tentativas) {
      await expect(banco.comAdmin(admin, tentativa)).rejects.toThrow(/permission denied/i);
    }
  });

  it('admin tira um módulo do plano (DELETE em plano_modulos)', async () => {
    const admin = { usuarioId: await criarUsuario() };
    const planoId = await criarPlano();
    await dono.query(`insert into plano_modulos (plano_id, modulo) values ($1, 'dre')`, [planoId]);
    const apagados = await banco.comAdmin(admin, async (tx) =>
      tx.planoModulo.deleteMany({ where: { planoId } }),
    );
    expect(apagados.count).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Migration plataforma_planos_protecoes (S2.1, correções da revisão de segurança)
// ---------------------------------------------------------------------------

/** Arquivo da empresa, gravado pelo dono (sem RLS). */
async function criarArquivo(organizacaoId: string): Promise<string> {
  const id = randomUUID();
  await dono.query(
    `insert into arquivos (id, organizacao_id, chave_storage, mime, tamanho_bytes, categoria)
     values ($1, $2, $3, 'application/pdf', 10, 'nota_fiscal')`,
    [id, organizacaoId, `org/${organizacaoId}/nf/${id}.pdf`],
  );
  return id;
}

async function alterarFatura(id: string, sets: string, valores: unknown[] = []): Promise<pg.QueryResult> {
  return dono.query(`update faturas_plataforma set ${sets} where id = $1`, [id, ...valores]);
}

const REGISTRAR_NF = `nf_numero = '123', nf_emitida_em = '2027-01-15', nf_registrada_em = now()`;

describe('plataforma_planos_protecoes: vigência na borda (D16)', () => {
  it("borda '[]': vigência que começa no dia em que a anterior termina é recusada (o dia é das duas)", async () => {
    const empresa = await criarEmpresa();
    await inserirAssinatura({ organizacaoId: empresa }, '2027-01-01', '2027-01-31');
    await expect(inserirAssinatura({ organizacaoId: empresa }, '2027-01-31', SEM_FIM)).rejects.toThrow(
      /assinaturas_plataforma_vigencia_org_ex/,
    );
    // A seguinte começa no dia seguinte ao fim da anterior.
    await expect(inserirAssinatura({ organizacaoId: empresa }, '2027-02-01', SEM_FIM)).resolves.toBeTypeOf(
      'string',
    );
  });
});

describe('plataforma_planos_protecoes: fatura terminal', () => {
  it('paga e cancelada são terminais: o status não muda mais', async () => {
    const paga = await inserirFatura({ organizacaoId: await criarEmpresa() });
    await alterarFatura(paga, `status = 'paga', paga_em = now()`);
    await expect(alterarFatura(paga, `status = 'emitida', paga_em = null`)).rejects.toThrow(/terminal/);
    await expect(
      alterarFatura(paga, `status = 'cancelada', paga_em = null, cancelada_em = now()`),
    ).rejects.toThrow(/terminal/);
    const cancelada = await inserirFatura({ organizacaoId: await criarEmpresa() });
    await alterarFatura(cancelada, `status = 'cancelada', cancelada_em = now()`);
    await expect(alterarFatura(cancelada, `status = 'emitida', cancelada_em = null`)).rejects.toThrow(
      /terminal/,
    );
  });

  it('fora de emitida/vencida, total, itens, vencimento, competência e titular ficam congelados', async () => {
    const empresa = await criarEmpresa();
    const fatura = await inserirFatura({ organizacaoId: empresa });
    await alterarFatura(fatura, `status = 'vencida', total = '160.00'`);
    await alterarFatura(fatura, `status = 'paga', paga_em = now()`);
    const mudancas = [
      `total = '1.00'`,
      `itens = '[{"x":1}]'`,
      `vencimento = '2027-02-10'`,
      `competencia = '2027-02-01'`,
      `organizacao_id = '${await criarEmpresa()}'`,
      `paga_em = now() - interval '1 day'`,
    ];
    for (const sets of mudancas) {
      await expect(alterarFatura(fatura, sets)).rejects.toThrow(/não muda de valor/);
    }
  });

  it('CHECK nos dois sentidos: paga_em só na paga, cancelada_em só na cancelada', async () => {
    const fatura = await inserirFatura({ organizacaoId: await criarEmpresa() });
    await expect(alterarFatura(fatura, `paga_em = now()`)).rejects.toThrow(/faturas_plataforma_paga_ck/);
    await expect(alterarFatura(fatura, `cancelada_em = now()`)).rejects.toThrow(
      /faturas_plataforma_cancelada_ck/,
    );
    await expect(alterarFatura(fatura, `status = 'paga'`)).rejects.toThrow(/faturas_plataforma_paga_ck/);
  });

  it('NF na fatura paga: registrada uma vez depois do pagamento; registrada, não muda', async () => {
    const empresa = await criarEmpresa();
    const fatura = await inserirFatura({ organizacaoId: empresa });
    await alterarFatura(fatura, `status = 'paga', paga_em = now()`);
    const pdf = await criarArquivo(empresa);
    await expect(
      alterarFatura(fatura, `${REGISTRAR_NF}, nf_pdf_arquivo_id = $2`, [pdf]),
    ).resolves.toBeDefined();
    await expect(alterarFatura(fatura, `nf_numero = '124'`)).rejects.toThrow(/NF da fatura paga não muda/);
    await expect(alterarFatura(fatura, `nf_link = 'https://nf.exemplo/1'`)).rejects.toThrow(
      /NF da fatura paga não muda/,
    );
  });

  it('NF: na emitida pode ser corrigida; na cancelada não entra; inconsistente é recusada', async () => {
    const emitida = await inserirFatura({ organizacaoId: await criarEmpresa() });
    await alterarFatura(emitida, REGISTRAR_NF);
    await expect(alterarFatura(emitida, `nf_numero = '999'`)).resolves.toBeDefined();
    await expect(alterarFatura(emitida, `nf_numero = null`)).rejects.toThrow(
      /faturas_plataforma_nota_fiscal_ck/,
    );

    const semNumero = await inserirFatura({ organizacaoId: await criarEmpresa() });
    await expect(alterarFatura(semNumero, `nf_link = 'https://nf.exemplo/1'`)).rejects.toThrow(
      /faturas_plataforma_nota_fiscal_ck/,
    );

    const cancelada = await inserirFatura({ organizacaoId: await criarEmpresa() });
    await alterarFatura(cancelada, `status = 'cancelada', cancelada_em = now()`);
    await expect(alterarFatura(cancelada, REGISTRAR_NF)).rejects.toThrow(/NF da fatura cancelada não muda/);
  });

  it('o admin pela aplicação também não reabre a fatura paga', async () => {
    const fatura = await inserirFatura({ organizacaoId: await criarEmpresa() });
    await alterarFatura(fatura, `status = 'paga', paga_em = now()`);
    const reabrir = banco.comAdmin({ usuarioId: await criarUsuario() }, async (tx) =>
      tx.faturaPlataforma.updateMany({ where: { id: fatura }, data: { status: 'emitida', pagaEm: null } }),
    );
    await expect(reabrir).rejects.toThrow();
  });
});

describe('plataforma_planos_protecoes: arquivo da NF', () => {
  it('fatura de empresa: só arquivo da própria empresa (FK composta)', async () => {
    const empresa = await criarEmpresa();
    const fatura = await inserirFatura({ organizacaoId: empresa });
    const deOutra = await criarArquivo(await criarEmpresa());
    await expect(alterarFatura(fatura, `${REGISTRAR_NF}, nf_xml_arquivo_id = $2`, [deOutra])).rejects.toThrow(
      /faturas_plataforma_nf_xml_org_fk|não é da empresa titular/,
    );
    const daEmpresa = await criarArquivo(empresa);
    await expect(
      alterarFatura(fatura, `${REGISTRAR_NF}, nf_xml_arquivo_id = $2`, [daEmpresa]),
    ).resolves.toBeDefined();
  });

  it('fatura de grupo: só arquivo da empresa titular do grupo (trigger)', async () => {
    const { grupoId, titularId, outraId } = await novoGrupo();
    const fatura = await inserirFatura({ grupoId });
    const daMembro = await criarArquivo(outraId);
    await expect(
      alterarFatura(fatura, `${REGISTRAR_NF}, nf_pdf_arquivo_id = $2`, [daMembro]),
    ).rejects.toThrow(/não é da empresa titular/);
    const daTitular = await criarArquivo(titularId);
    await expect(
      alterarFatura(fatura, `${REGISTRAR_NF}, nf_pdf_arquivo_id = $2`, [daTitular]),
    ).resolves.toBeDefined();
  });
});

describe('plataforma_planos_protecoes: arquivos', () => {
  it('sha256 e confirmado_em só passam de nulo a valor', async () => {
    const ator = await novaEmpresaComUsuario();
    const id = await criarArquivo(ator.organizacaoId);
    const confirmar = async (sha256: string): Promise<number> => {
      const atualizar = async (tx: Tx): Promise<number> =>
        (await tx.arquivo.updateMany({ where: { id }, data: { sha256, confirmadoEm: new Date() } })).count;
      return banco.comTenant(ator, atualizar);
    };
    expect(await confirmar('a'.repeat(64))).toBe(1);
    await expect(confirmar('b'.repeat(64))).rejects.toThrow();
    await expect(dono.query(`update arquivos set confirmado_em = null where id = $1`, [id])).rejects.toThrow(
      /não são regravados/,
    );
  });

  it('a empresa B não altera o sha256 de um arquivo da A (0 linhas)', async () => {
    const empresaA = await novaEmpresaComUsuario();
    const empresaB = await novaEmpresaComUsuario();
    const id = await criarArquivo(empresaA.organizacaoId);
    const alterados = await banco.comTenant(empresaB, async (tx) =>
      tx.arquivo.updateMany({ where: { id }, data: { sha256: 'c'.repeat(64) } }),
    );
    expect(alterados.count).toBe(0);
  });

  it('enviado_por: empresa e admin só gravam o próprio usuário; nulo só o sistema', async () => {
    const ator = await novaEmpresaComUsuario();
    const novo = (enviadoPor: string | null): NovoArquivo => ({
      id: randomUUID(),
      organizacaoId: ator.organizacaoId,
      chaveStorage: `org/${ator.organizacaoId}/teste/${randomUUID()}.pdf`,
      mime: 'application/pdf',
      tamanhoBytes: 10n,
      categoria: 'outro',
      enviadoPor,
    });
    const gravar = (arquivo: NovoArquivo) => async (tx: Tx) => tx.arquivo.createMany({ data: [arquivo] });
    await expect(banco.comTenant(ator, gravar(novo(null)))).rejects.toThrow(/row-level security/i);
    const admin = { usuarioId: await criarUsuario() };
    await expect(banco.comAdmin(admin, gravar(novo(ator.usuarioId)))).rejects.toThrow(/row-level security/i);
    await expect(banco.comAdmin(admin, gravar(novo(null)))).rejects.toThrow(/row-level security/i);
    expect((await banco.comAdmin(admin, gravar(novo(admin.usuarioId)))).count).toBe(1);
    expect((await banco.comSistema(gravar(novo(null)))).count).toBe(1);
  });
});

describe('plataforma_planos_protecoes: notificações', () => {
  async function notificar(usuarioId: string, organizacaoId: string): Promise<string> {
    const id = randomUUID();
    await dono.query(
      `insert into notificacoes (id, organizacao_id, usuario_id, tipo, titulo) values ($1, $2, $3, 'teste', 'Olá')`,
      [id, organizacaoId, usuarioId],
    );
    return id;
  }
  const marcar =
    (id: string, lidaEm: Date | null) =>
    async (tx: Tx): Promise<number> =>
      (await tx.notificacao.updateMany({ where: { id }, data: { lidaEm } })).count;

  it('lida_em só passa de nulo a um instante passado e não volta a nulo nem muda', async () => {
    const ator = await novaEmpresaComUsuario();
    const futura = await notificar(ator.usuarioId, ator.organizacaoId);
    await expect(banco.comTenant(ator, marcar(futura, new Date(Date.now() + 3_600_000)))).rejects.toThrow();

    const id = await notificar(ator.usuarioId, ator.organizacaoId);
    expect(await banco.comTenant(ator, marcar(id, new Date(Date.now() - 1000)))).toBe(1);
    await expect(banco.comTenant(ator, marcar(id, null))).rejects.toThrow();
    await expect(banco.comTenant(ator, marcar(id, new Date(Date.now() - 2000)))).rejects.toThrow();
  });

  it('o usuário não marca a notificação de um colega nem a dele em outra empresa (0 linhas)', async () => {
    const ator = await novaEmpresaComUsuario();
    const colega = await criarUsuario();
    await vincular(ator.organizacaoId, colega);
    const outraEmpresa = await criarEmpresa();
    await vincular(outraEmpresa, ator.usuarioId);
    const doColega = await notificar(colega, ator.organizacaoId);
    const naOutra = await notificar(ator.usuarioId, outraEmpresa);
    const agora = new Date(Date.now() - 1000);
    expect(await banco.comTenant(ator, marcar(doColega, agora))).toBe(0);
    expect(await banco.comTenant(ator, marcar(naOutra, agora))).toBe(0);
  });
});

describe('plataforma_planos_protecoes: grupo e funções', () => {
  it('comGrupo (somente leitura) do gestor lê a assinatura do grupo', async () => {
    const { grupoId } = await novoGrupo();
    const gestor = await criarUsuario();
    await vincularAoGrupo(grupoId, gestor);
    const assinatura = await inserirAssinatura({ grupoId }, '2027-01-01', SEM_FIM);
    const contexto = { ...SEM_CONTEXTO, usuarioId: gestor, grupoId, somenteLeitura: true };
    expect(await banco.comContexto(contexto, contarAssinatura(assinatura))).toBe(1);
  });

  it('gestor com vínculo suspenso não lê a fatura do grupo', async () => {
    const { grupoId } = await novoGrupo();
    const gestor = await criarUsuario();
    await vincularAoGrupo(grupoId, gestor);
    await dono.query(
      `update grupo_usuarios set status = 'suspenso' where grupo_id = $1 and usuario_id = $2`,
      [grupoId, gestor],
    );
    const fatura = await inserirFatura({ grupoId });
    const contexto = { ...SEM_CONTEXTO, usuarioId: gestor, grupoId, somenteLeitura: true };
    expect(await banco.comContexto(contexto, contarFatura(fatura))).toBe(0);
  });

  it('app_grupo_da_org() não é executável por PUBLIC, só por zflow_app', async () => {
    const { rows } = await dono.query<{ publico: boolean; app: boolean }>(
      `select has_function_privilege('public', 'app_grupo_da_org()', 'execute') as publico,
              has_function_privilege('zflow_app', 'app_grupo_da_org()', 'execute') as app`,
    );
    expect(rows[0]).toEqual({ publico: false, app: true });
  });

  it('a política da assinatura chama app_grupo_da_org() como subconsulta (uma vez por consulta)', async () => {
    const { rows } = await dono.query<{ qual: string }>(
      `select qual from pg_policies where tablename = 'assinaturas_plataforma' and policyname = 'ler'`,
    );
    expect(rows[0]?.qual).toMatch(/\(\s*SELECT app_grupo_da_org\(\)/i);
  });
});
