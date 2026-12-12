// S0.5 · migration 01 fundacao (docs/04 P03): RLS falha fechado, isolamento e imutabilidade das tabelas técnicas.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { Banco, type Tx } from '../banco.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');
/** Dono do schema: ignora o RLS (não tem FORCE). Só para preparar linhas e provar o trigger. */
const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });

afterAll(async () => {
  await banco.encerrar();
  await dono.end();
});

const SEM_CONTEXTO = { organizacaoId: null, usuarioId: null, sistema: false };

function novoAtor(): { organizacaoId: string; usuarioId: string } {
  return { organizacaoId: randomUUID(), usuarioId: randomUUID() };
}

async function auditoriaComoDono(organizacaoId: string | null): Promise<bigint> {
  const { rows } = await dono.query<{ id: string }>(
    `insert into auditoria_logs (organizacao_id, acao, entidade_tipo, entidade_id)
     values ($1, 'teste.criado', 'teste', $2) returning id::text as id`,
    [organizacaoId, randomUUID()],
  );
  return BigInt(rows[0]?.id ?? '0');
}

async function outboxComoDono(organizacaoId: string | null): Promise<bigint> {
  const { rows } = await dono.query<{ id: string }>(
    `insert into eventos_outbox (organizacao_id, tipo, agregado_tipo, agregado_id, payload)
     values ($1, 'teste.criado', 'teste', $2, '{}'::jsonb) returning id::text as id`,
    [organizacaoId, randomUUID()],
  );
  return BigInt(rows[0]?.id ?? '0');
}

async function idempotenciaComoDono(usuarioId: string): Promise<string> {
  const chave = randomUUID();
  await dono.query(
    `insert into idempotencia (usuario_id, chave, metodo_rota, hash_corpo) values ($1, $2, 'POST /teste', 'h')`,
    [usuarioId, chave],
  );
  return chave;
}

const contarAuditoria = (id: bigint) => async (tx: Tx) => tx.auditoriaLog.count({ where: { id } });
const contarOutbox = (id: bigint) => async (tx: Tx) => tx.eventoOutbox.count({ where: { id } });
const contarIdempotencia = (usuarioId: string, chave: string) => async (tx: Tx) =>
  tx.idempotencia.count({ where: { usuarioId, chave } });

describe('fundacao: RLS falha fechado sem contexto', () => {
  it('sem contexto, auditoria_logs, eventos_outbox e idempotencia devolvem 0 linhas', async () => {
    const { organizacaoId, usuarioId } = novoAtor();
    const auditoria = await auditoriaComoDono(organizacaoId);
    const outbox = await outboxComoDono(organizacaoId);
    const chave = await idempotenciaComoDono(usuarioId);

    const vistos = await banco.comContexto(SEM_CONTEXTO, async (tx) => ({
      auditoria: await contarAuditoria(auditoria)(tx),
      outbox: await contarOutbox(outbox)(tx),
      idempotencia: await contarIdempotencia(usuarioId, chave)(tx),
    }));

    expect(vistos).toEqual({ auditoria: 0, outbox: 0, idempotencia: 0 });
    // As linhas existem: o dono (sem RLS) as vê.
    const { rows } = await dono.query<{ n: number }>(
      'select count(*)::int as n from auditoria_logs where id = $1',
      [auditoria.toString()],
    );
    expect(rows[0]?.n).toBe(1);
  });

  it('auditoria sem empresa (organizacao_id nulo) não aparece para contexto de empresa', async () => {
    const id = await auditoriaComoDono(null);
    expect(await banco.comTenant(novoAtor(), contarAuditoria(id))).toBe(0);
    expect(await banco.comSistema(contarAuditoria(id))).toBe(1);
  });
});

describe('fundacao: auditoria_logs é imutável', () => {
  it('zflow_api não tem UPDATE nem DELETE (permission denied), nem como sistema', async () => {
    const ator = novoAtor();
    const id = await auditoriaComoDono(ator.organizacaoId);

    const atualizar = banco.comTenant(
      ator,
      async (tx) => tx.$executeRaw`update auditoria_logs set acao = 'adulterada' where id = ${id}`,
    );
    await expect(atualizar).rejects.toThrow(/permission denied/i);

    const apagar = banco.comSistema(
      async (tx) => tx.$executeRaw`delete from auditoria_logs where id = ${id}`,
    );
    await expect(apagar).rejects.toThrow(/permission denied/i);

    expect(await banco.comTenant(ator, contarAuditoria(id))).toBe(1);
  });

  it('nem o dono do schema altera: o trigger recusar_alteracao recusa UPDATE e DELETE', async () => {
    const id = (await auditoriaComoDono(randomUUID())).toString();

    await expect(
      dono.query(`update auditoria_logs set acao = 'adulterada' where id = $1`, [id]),
    ).rejects.toThrow('tabela auditoria_logs é imutável: UPDATE não permitido');
    await expect(dono.query('delete from auditoria_logs where id = $1', [id])).rejects.toThrow(
      'tabela auditoria_logs é imutável: DELETE não permitido',
    );

    const { rows } = await dono.query<{ acao: string }>('select acao from auditoria_logs where id = $1', [
      id,
    ]);
    expect(rows).toEqual([{ acao: 'teste.criado' }]);
  });

  it('nem o dono do schema esvazia: o trigger de comando recusa TRUNCATE (em transação desfeita)', async () => {
    const id = (await auditoriaComoDono(randomUUID())).toString();
    const conexao = await dono.connect();
    try {
      await conexao.query('begin');
      await expect(conexao.query('truncate auditoria_logs')).rejects.toThrow(
        'tabela auditoria_logs é imutável: TRUNCATE não permitido',
      );
    } finally {
      await conexao.query('rollback');
      conexao.release();
    }
    const { rows } = await dono.query<{ n: number }>(
      'select count(*)::int as n from auditoria_logs where id = $1',
      [id],
    );
    expect(rows[0]?.n).toBe(1);
  });

  it('zflow_api não tem TRUNCATE na auditoria (permission denied), nem como sistema', async () => {
    const id = await auditoriaComoDono(randomUUID());
    // Se o TRUNCATE passasse, o erro sentinela desfaria a transação e o teste falharia na mensagem.
    const esvaziar = banco.comSistema(async (tx) => {
      await tx.$executeRaw`truncate auditoria_logs`;
      throw new Error('TRUNCATE passou');
    });
    await expect(esvaziar).rejects.toThrow(/permission denied/i);
    expect(await banco.comSistema(contarAuditoria(id))).toBe(1);
  });
});

describe('fundacao: set_config não vaza entre transações', () => {
  it('depois de comTenant e comSistema, a transação sem contexto não vê linhas e app_*() voltam ao padrão', async () => {
    const ator = novoAtor();
    const auditoria = await auditoriaComoDono(ator.organizacaoId);
    const outbox = await outboxComoDono(ator.organizacaoId);

    expect(await banco.comTenant(ator, contarAuditoria(auditoria))).toBe(1);
    expect(await banco.comSistema(contarOutbox(outbox))).toBe(1);

    for (let i = 0; i < 3; i += 1) {
      const visto = await banco.comContexto(SEM_CONTEXTO, async (tx) => {
        const [funcoes] = await tx.$queryRaw<Record<string, unknown>[]>`select
          app_org() as org, app_usuario() as usuario, app_admin() as admin, app_sistema() as sistema,
          app_grupo() as grupo, app_org_contraparte() as contraparte,
          app_somente_leitura() as "somenteLeitura"`;
        return {
          funcoes,
          auditoria: await contarAuditoria(auditoria)(tx),
          outbox: await contarOutbox(outbox)(tx),
        };
      });
      expect(visto).toEqual({
        funcoes: {
          org: null,
          usuario: null,
          admin: false,
          sistema: false,
          grupo: null,
          contraparte: null,
          somenteLeitura: false,
        },
        auditoria: 0,
        outbox: 0,
      });
    }
  });
});

describe('fundacao: isolamento entre empresas e contextos', () => {
  it('auditoria: a mesma empresa vê, outra empresa vê 0, admin e sistema veem', async () => {
    const empresaA = novoAtor();
    const id = await auditoriaComoDono(empresaA.organizacaoId);

    expect(await banco.comTenant(empresaA, contarAuditoria(id))).toBe(1);
    expect(await banco.comTenant({ ...novoAtor(), usuarioId: empresaA.usuarioId }, contarAuditoria(id))).toBe(
      0,
    );
    expect(await banco.comAdmin({ usuarioId: randomUUID() }, contarAuditoria(id))).toBe(1);
    expect(await banco.comSistema(contarAuditoria(id))).toBe(1);
  });

  it('auditoria gravada pela empresa (createMany, sem RETURNING) é lida por ela e não pela outra', async () => {
    const empresaA = novoAtor();
    const entidadeId = randomUUID();
    const gravadas = await banco.comTenant(empresaA, async (tx) =>
      tx.auditoriaLog.createMany({
        data: [
          { organizacaoId: empresaA.organizacaoId, acao: 'teste.criado', entidadeTipo: 'teste', entidadeId },
        ],
      }),
    );
    expect(gravadas.count).toBe(1);

    const contar = async (tx: Tx): Promise<number> => tx.auditoriaLog.count({ where: { entidadeId } });
    expect(await banco.comTenant(empresaA, contar)).toBe(1);
    expect(await banco.comTenant(novoAtor(), contar)).toBe(0);
  });

  it('outbox: empresa grava sem RETURNING mas não lê; só o sistema lê; admin não lê', async () => {
    const empresaA = novoAtor();
    const agregadoId = randomUUID();
    const gravados = await banco.comTenant(empresaA, async (tx) =>
      tx.eventoOutbox.createMany({
        data: [
          {
            organizacaoId: empresaA.organizacaoId,
            tipo: 'teste.criado',
            agregadoTipo: 'teste',
            agregadoId,
            payload: { valor: '10.00' },
          },
        ],
      }),
    );
    expect(gravados.count).toBe(1);

    const contar = async (tx: Tx): Promise<number> => tx.eventoOutbox.count({ where: { agregadoId } });
    expect(await banco.comTenant(empresaA, contar)).toBe(0);
    expect(await banco.comAdmin({ usuarioId: randomUUID() }, contar)).toBe(0);
    expect(await banco.comSistema(contar)).toBe(1);
  });

  it('outbox: contexto de empresa não marca nem apaga eventos (0 linhas afetadas)', async () => {
    const ator = novoAtor();
    const id = await outboxComoDono(ator.organizacaoId);

    const afetadas = await banco.comTenant(ator, async (tx) => ({
      marcadas: await tx.$executeRaw`update eventos_outbox set processado_em = now() where id = ${id}`,
      apagadas: await tx.$executeRaw`delete from eventos_outbox where id = ${id}`,
    }));
    expect(afetadas).toEqual({ marcadas: 0, apagadas: 0 });

    const marcadasPeloSistema = await banco.comSistema(
      async (tx) => tx.$executeRaw`update eventos_outbox set processado_em = now() where id = ${id}`,
    );
    expect(marcadasPeloSistema).toBe(1);
  });

  it('restrição para o backend: INSERT ... RETURNING no outbox sob contexto de empresa é recusado pelo RLS', async () => {
    const ator = novoAtor();
    const agregadoId = randomUUID();
    const comRetorno = banco.comTenant(ator, async (tx) =>
      tx.eventoOutbox.create({
        data: {
          organizacaoId: ator.organizacaoId,
          tipo: 'teste.criado',
          agregadoTipo: 'teste',
          agregadoId,
          payload: {},
        },
      }),
    );
    await expect(comRetorno).rejects.toThrow(/row-level security/i);
    // A transação inteira foi desfeita: o evento não ficou gravado.
    expect(await banco.comSistema(async (tx) => tx.eventoOutbox.count({ where: { agregadoId } }))).toBe(0);
  });
});

describe('fundacao: idempotencia por usuário', () => {
  it('INSERT com usuario_id diferente de app_usuario() é recusado pelo RLS', async () => {
    const usuarioId = randomUUID();
    const outroUsuario = randomUUID();
    const chave = randomUUID();
    const gravar = banco.comUsuario(usuarioId, async (tx) =>
      tx.idempotencia.createMany({
        data: [{ usuarioId: outroUsuario, chave, metodoRota: 'POST /teste', hashCorpo: 'h' }],
      }),
    );
    await expect(gravar).rejects.toThrow(/row-level security/i);
    expect(await banco.comSistema(contarIdempotencia(outroUsuario, chave))).toBe(0);
  });

  it('o próprio usuário grava e lê; outro usuário vê 0; o sistema vê mas não grava', async () => {
    const usuarioId = randomUUID();
    const chave = randomUUID();
    const gravadas = await banco.comUsuario(usuarioId, async (tx) =>
      tx.idempotencia.createMany({
        data: [{ usuarioId, chave, metodoRota: 'POST /teste', hashCorpo: 'h' }],
      }),
    );
    expect(gravadas.count).toBe(1);

    expect(await banco.comUsuario(usuarioId, contarIdempotencia(usuarioId, chave))).toBe(1);
    expect(await banco.comUsuario(randomUUID(), contarIdempotencia(usuarioId, chave))).toBe(0);
    expect(await banco.comSistema(contarIdempotencia(usuarioId, chave))).toBe(1);

    const sistemaGrava = banco.comSistema(async (tx) =>
      tx.idempotencia.createMany({
        data: [{ usuarioId: randomUUID(), chave: randomUUID(), metodoRota: 'POST /teste', hashCorpo: 'h' }],
      }),
    );
    await expect(sistemaGrava).rejects.toThrow(/row-level security/i);
  });
});

function eventoDe(
  organizacaoId: string | null,
  agregadoId: string,
): {
  organizacaoId: string | null;
  tipo: string;
  agregadoTipo: string;
  agregadoId: string;
  payload: Record<string, string>;
} {
  return { organizacaoId, tipo: 'teste.criado', agregadoTipo: 'teste', agregadoId, payload: {} };
}

describe('fundacao: escrita só na própria empresa e em nome do próprio usuário', () => {
  it('empresa A não grava evento no outbox com organizacao_id da empresa B', async () => {
    const empresaA = novoAtor();
    const agregadoId = randomUUID();
    const gravar = banco.comTenant(empresaA, async (tx) =>
      tx.eventoOutbox.createMany({ data: [eventoDe(randomUUID(), agregadoId)] }),
    );
    await expect(gravar).rejects.toThrow(/row-level security/i);
    expect(await banco.comSistema(async (tx) => tx.eventoOutbox.count({ where: { agregadoId } }))).toBe(0);
  });

  it('empresa A não grava auditoria com organizacao_id da empresa B', async () => {
    const empresaA = novoAtor();
    const entidadeId = randomUUID();
    const gravar = banco.comTenant(empresaA, async (tx) =>
      tx.auditoriaLog.createMany({
        data: [{ organizacaoId: randomUUID(), acao: 'teste.criado', entidadeTipo: 'teste', entidadeId }],
      }),
    );
    await expect(gravar).rejects.toThrow(/row-level security/i);
    expect(await banco.comSistema(async (tx) => tx.auditoriaLog.count({ where: { entidadeId } }))).toBe(0);
  });

  it('auditoria recusa usuario_id diferente de app_usuario() (comTenant e comUsuario)', async () => {
    const empresaA = novoAtor();
    const entidadeId = randomUUID();
    const comoOutro = { acao: 'teste.criado', entidadeTipo: 'teste', entidadeId, usuarioId: randomUUID() };

    const naEmpresa = banco.comTenant(empresaA, async (tx) =>
      tx.auditoriaLog.createMany({ data: [{ ...comoOutro, organizacaoId: empresaA.organizacaoId }] }),
    );
    await expect(naEmpresa).rejects.toThrow(/row-level security/i);

    const semEmpresa = banco.comUsuario(empresaA.usuarioId, async (tx) =>
      tx.auditoriaLog.createMany({ data: [{ ...comoOutro, organizacaoId: null }] }),
    );
    await expect(semEmpresa).rejects.toThrow(/row-level security/i);
    expect(await banco.comSistema(async (tx) => tx.auditoriaLog.count({ where: { entidadeId } }))).toBe(0);
  });

  it('comUsuario grava auditoria sem empresa, com usuario_id próprio ou nulo', async () => {
    const usuarioId = randomUUID();
    const entidadeId = randomUUID();
    const base = { organizacaoId: null, acao: 'teste.login', entidadeTipo: 'teste', entidadeId };
    const gravadas = await banco.comUsuario(usuarioId, async (tx) =>
      tx.auditoriaLog.createMany({
        data: [
          { ...base, usuarioId },
          { ...base, usuarioId: null },
        ],
      }),
    );
    expect(gravadas.count).toBe(2);
    expect(await banco.comSistema(async (tx) => tx.auditoriaLog.count({ where: { entidadeId } }))).toBe(2);
  });

  it('sistema grava auditoria de qualquer empresa em nome de qualquer usuário', async () => {
    const entidadeId = randomUUID();
    const gravadas = await banco.comSistema(async (tx) =>
      tx.auditoriaLog.createMany({
        data: [
          {
            organizacaoId: randomUUID(),
            usuarioId: randomUUID(),
            acao: 'teste.job',
            entidadeTipo: 'teste',
            entidadeId,
          },
        ],
      }),
    );
    expect(gravadas.count).toBe(1);
  });
});

describe('fundacao: leitura consolidada (somente_leitura) não gera evento', () => {
  it('com app.somente_leitura ligado, INSERT no outbox é recusado mesmo na própria empresa', async () => {
    const ator = novoAtor();
    const agregadoId = randomUUID();
    const contexto = { ...ator, sistema: false, grupoId: randomUUID(), somenteLeitura: true };
    const gravar = banco.comContexto(contexto, async (tx) =>
      tx.eventoOutbox.createMany({ data: [eventoDe(ator.organizacaoId, agregadoId)] }),
    );
    await expect(gravar).rejects.toThrow(/row-level security/i);
    expect(await banco.comSistema(async (tx) => tx.eventoOutbox.count({ where: { agregadoId } }))).toBe(0);
  });

  it('com app.somente_leitura ligado, a auditoria continua aceitando o registro', async () => {
    const ator = novoAtor();
    const entidadeId = randomUUID();
    const contexto = { ...ator, sistema: false, somenteLeitura: true };
    const gravadas = await banco.comContexto(contexto, async (tx) =>
      tx.auditoriaLog.createMany({
        data: [{ organizacaoId: ator.organizacaoId, acao: 'teste.lido', entidadeTipo: 'teste', entidadeId }],
      }),
    );
    expect(gravadas.count).toBe(1);
  });
});

describe('fundacao: worker no outbox', () => {
  it('sistema não apaga evento pendente (0 linhas) e apaga o processado', async () => {
    const id = await outboxComoDono(randomUUID());
    const apagar = async (tx: Tx): Promise<number> =>
      tx.$executeRaw`delete from eventos_outbox where id = ${id}`;

    expect(await banco.comSistema(apagar)).toBe(0);
    expect(await banco.comSistema(contarOutbox(id))).toBe(1);

    await banco.comSistema(
      async (tx) => tx.$executeRaw`update eventos_outbox set processado_em = now() where id = ${id}`,
    );
    expect(await banco.comSistema(apagar)).toBe(1);
    expect(await banco.comSistema(contarOutbox(id))).toBe(0);
  });

  it('sistema não altera o evento (payload: permission denied), só as colunas de controle', async () => {
    const id = await outboxComoDono(randomUUID());
    const alterarPayload = banco.comSistema(
      async (tx) =>
        tx.$executeRaw`update eventos_outbox set payload = '{"adulterado":true}'::jsonb where id = ${id}`,
    );
    await expect(alterarPayload).rejects.toThrow(/permission denied/i);

    const controle = await banco.comSistema(
      async (tx) => tx.$executeRaw`update eventos_outbox
        set processado_em = now(), tentativas = tentativas + 1, ultimo_erro = 'falhou' where id = ${id}`,
    );
    expect(controle).toBe(1);
    const { rows } = await dono.query<{ payload: unknown }>(
      'select payload from eventos_outbox where id = $1',
      [id.toString()],
    );
    expect(rows).toEqual([{ payload: {} }]);
  });
});
