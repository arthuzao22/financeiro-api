// S3.6 · migration 05 contas_financeiras (docs/04 P10, D22, D48): CHECKs de tipo, nome, formatos
// bancários e do trio banco/agência/conta; saldos numeric(15,2) exatos com sinal; nome único por
// empresa (citext, ativas e inativas); trio único por empresa e tipo; RLS (a plataforma lê, mas não
// grava) e GRANT sem DELETE nem UPDATE de id, organizacao_id e created_at.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import {
  comoApp,
  type ContextoApp,
  criarEmpresa,
  dono,
  encerrarPools,
  inserirConta,
  type NovaConta,
} from './cenario-de-cadastros.js';

afterAll(async () => {
  await encerrarPools();
});

const recusa = (constraint: string): object => ({ code: '23514', constraint });
const SEM_PERMISSAO = { code: '42501' };
const TRIO = { bancoCodigo: '341', agencia: '1234', conta: '56789-0' } as const;
const SEM_TRIO = { bancoCodigo: null, agencia: null, conta: null } as const;

async function saldosDe(id: string): Promise<{ saldo_inicial: string; saldo_atual: string }> {
  const { rows } = await dono.query<{ saldo_inicial: string; saldo_atual: string }>(
    `select saldo_inicial::text, saldo_atual::text from contas_financeiras where id = $1`,
    [id],
  );
  const linha = rows[0];
  if (linha === undefined) throw new Error(`conta não encontrada: ${id}`);
  return linha;
}

async function contarComo(contexto: ContextoApp, organizacaoId: string): Promise<number> {
  const { rows } = await comoApp(contexto, async (c) =>
    c.query<{ n: number }>(`select count(*)::int as n from contas_financeiras where organizacao_id = $1`, [
      organizacaoId,
    ]),
  );
  return rows[0]?.n ?? -1;
}

describe('contas_financeiras: CHECKs', () => {
  it('tipo fora de banco, caixa, gateway e aplicacao é recusado; os quatro são aceitos', async () => {
    const organizacaoId = await criarEmpresa();
    for (const tipo of ['corrente', 'BANCO', '']) {
      await expect(inserirConta({ organizacaoId, tipo })).rejects.toMatchObject(
        recusa('contas_financeiras_tipo_ck'),
      );
    }
    await expect(inserirConta({ organizacaoId, tipo: 'banco', ...TRIO })).resolves.toBeTypeOf('string');
    for (const tipo of ['caixa', 'gateway', 'aplicacao']) {
      await expect(inserirConta({ organizacaoId, tipo })).resolves.toBeTypeOf('string');
    }
  });

  it('D48: banco exige o trio; caixa proíbe; gateway e aplicação aceitam com ou sem', async () => {
    const organizacaoId = await criarEmpresa();
    await expect(inserirConta({ organizacaoId, tipo: 'banco', ...SEM_TRIO })).rejects.toMatchObject(
      recusa('contas_financeiras_dados_bancarios_ck'),
    );
    await expect(inserirConta({ organizacaoId, tipo: 'caixa', ...TRIO })).rejects.toMatchObject(
      recusa('contas_financeiras_dados_bancarios_ck'),
    );
    for (const tipo of ['gateway', 'aplicacao']) {
      await expect(inserirConta({ organizacaoId, tipo, ...TRIO })).resolves.toBeTypeOf('string');
      await expect(inserirConta({ organizacaoId, tipo, ...SEM_TRIO })).resolves.toBeTypeOf('string');
    }
  });

  it('D48: trio incompleto (um ou dois dos três) é recusado em qualquer tipo', async () => {
    const organizacaoId = await criarEmpresa();
    const incompletos: Partial<NovaConta>[] = [
      { bancoCodigo: '341' },
      { agencia: '1234' },
      { conta: '1' },
      { bancoCodigo: '341', agencia: '1234' },
      { bancoCodigo: '341', conta: '1' },
      { agencia: '1234', conta: '1' },
    ];
    for (const tipo of ['banco', 'gateway', 'aplicacao', 'caixa']) {
      for (const parte of incompletos) {
        await expect(inserirConta({ organizacaoId, tipo, ...parte })).rejects.toMatchObject(
          recusa('contas_financeiras_dados_bancarios_ck'),
        );
      }
    }
  });

  it('formato do código do banco: exatamente 3 dígitos', async () => {
    const organizacaoId = await criarEmpresa();
    for (const bancoCodigo of ['34', '3411', 'abc', '34 1', '']) {
      await expect(
        inserirConta({ organizacaoId, tipo: 'banco', ...TRIO, bancoCodigo }),
      ).rejects.toMatchObject(recusa('contas_financeiras_banco_codigo_ck'));
    }
    await expect(
      inserirConta({ organizacaoId, tipo: 'banco', ...TRIO, bancoCodigo: '001' }),
    ).resolves.toBeTypeOf('string');
  });

  it('formato da agência: até 5 dígitos e o dígito verificador opcional (número ou X)', async () => {
    const organizacaoId = await criarEmpresa();
    for (const agencia of ['123456', '12-34', '1234-', '1234-XX', 'abcd', '', '1234.5']) {
      await expect(inserirConta({ organizacaoId, tipo: 'banco', ...TRIO, agencia })).rejects.toMatchObject(
        recusa('contas_financeiras_agencia_ck'),
      );
    }
    for (const agencia of ['1', '12345', '1234-5', '1234-X', '1234-x']) {
      await expect(inserirConta({ organizacaoId, tipo: 'banco', ...TRIO, agencia })).resolves.toBeTypeOf(
        'string',
      );
    }
  });

  it('formato da conta: até 20 dígitos e o dígito opcional (1 ou 2, número ou X)', async () => {
    const organizacaoId = await criarEmpresa();
    for (const conta of ['1'.repeat(21), '123-456', '12345-', '12345-0X0', 'abc', '', '12.345-6']) {
      await expect(inserirConta({ organizacaoId, tipo: 'banco', ...TRIO, conta })).rejects.toMatchObject(
        recusa('contas_financeiras_conta_ck'),
      );
    }
    for (const conta of ['1', '1'.repeat(20), '12345-6', '12345-67', '12345-X', '12345-xX']) {
      await expect(inserirConta({ organizacaoId, tipo: 'banco', ...TRIO, conta })).resolves.toBeTypeOf(
        'string',
      );
    }
  });

  it('nome vazio ou só com espaços é recusado; versão abaixo de 1 é recusada', async () => {
    const organizacaoId = await criarEmpresa();
    for (const nome of ['', '   ']) {
      await expect(inserirConta({ organizacaoId, nome })).rejects.toMatchObject(
        recusa('contas_financeiras_nome_ck'),
      );
    }
    for (const versao of [0, -1]) {
      await expect(inserirConta({ organizacaoId, versao })).rejects.toMatchObject(
        recusa('contas_financeiras_versao_ck'),
      );
    }
    const id = await inserirConta({ organizacaoId });
    await expect(
      dono.query(`update contas_financeiras set versao = 0 where id = $1`, [id]),
    ).rejects.toMatchObject(recusa('contas_financeiras_versao_ck'));
  });
});

describe('contas_financeiras: saldos numeric(15,2) exatos (D22)', () => {
  it.each(['-1500.00', '9999999999999.99', '-9999999999999.99', '0.01', '-0.01', '0.00'])(
    'saldo %s faz ida e volta sem perda, inicial e atual, em qualquer tipo',
    async (valor) => {
      const organizacaoId = await criarEmpresa();
      for (const tipo of ['caixa', 'gateway', 'aplicacao']) {
        const id = await inserirConta({ organizacaoId, tipo, saldoInicial: valor });
        expect(await saldosDe(id)).toEqual({ saldo_inicial: valor, saldo_atual: valor });
      }
      const banco = await inserirConta({ organizacaoId, tipo: 'banco', ...TRIO, saldoInicial: valor });
      expect(await saldosDe(banco)).toEqual({ saldo_inicial: valor, saldo_atual: valor });
    },
  );

  it('saldo acima de 13 dígitos inteiros é recusado (22003)', async () => {
    const organizacaoId = await criarEmpresa();
    for (const saldoInicial of ['10000000000000.00', '-10000000000000.00']) {
      await expect(inserirConta({ organizacaoId, saldoInicial })).rejects.toMatchObject({ code: '22003' });
    }
  });
});

describe('contas_financeiras: índices únicos', () => {
  it('nome único na empresa sem diferenciar maiúsculas, inclusive com a existente inativa (23505)', async () => {
    const organizacaoId = await criarEmpresa();
    await inserirConta({ organizacaoId, nome: 'Itaú Principal', ativo: false });
    for (const nome of ['Itaú Principal', 'ITAÚ PRINCIPAL', 'itaú principal']) {
      await expect(inserirConta({ organizacaoId, nome })).rejects.toMatchObject({
        code: '23505',
        constraint: 'contas_financeiras_nome_uk',
      });
    }
    await expect(
      inserirConta({ organizacaoId: await criarEmpresa(), nome: 'ITAÚ PRINCIPAL' }),
    ).resolves.toBeTypeOf('string');
  });

  it('renomear para o nome de outra conta (outra caixa) é recusado (23505)', async () => {
    const organizacaoId = await criarEmpresa();
    await inserirConta({ organizacaoId, nome: 'Caixa Loja' });
    const outra = await inserirConta({ organizacaoId, nome: 'Caixa Escritório' });
    await expect(
      dono.query(`update contas_financeiras set nome = 'CAIXA LOJA' where id = $1`, [outra]),
    ).rejects.toMatchObject({ code: '23505', constraint: 'contas_financeiras_nome_uk' });
  });

  it('trio repetido no mesmo tipo e empresa é recusado, inclusive com a existente inativa (23505)', async () => {
    const organizacaoId = await criarEmpresa();
    await inserirConta({ organizacaoId, tipo: 'banco', ...TRIO, ativo: false });
    await expect(inserirConta({ organizacaoId, tipo: 'banco', ...TRIO })).rejects.toMatchObject({
      code: '23505',
      constraint: 'contas_financeiras_bancaria_uk',
    });
    await inserirConta({ organizacaoId, tipo: 'gateway', ...TRIO });
    await expect(inserirConta({ organizacaoId, tipo: 'gateway', ...TRIO })).rejects.toMatchObject({
      code: '23505',
      constraint: 'contas_financeiras_bancaria_uk',
    });
  });

  it('o mesmo trio em outro tipo e a mesma conta em outra empresa são aceitos', async () => {
    const organizacaoId = await criarEmpresa();
    await inserirConta({ organizacaoId, tipo: 'banco', ...TRIO });
    await expect(inserirConta({ organizacaoId, tipo: 'aplicacao', ...TRIO })).resolves.toBeTypeOf('string');
    await expect(inserirConta({ organizacaoId, tipo: 'gateway', ...TRIO })).resolves.toBeTypeOf('string');
    await expect(
      inserirConta({ organizacaoId: await criarEmpresa(), tipo: 'banco', ...TRIO }),
    ).resolves.toBeTypeOf('string');
  });

  it('contas sem trio (caixa, gateway, aplicação) não conflitam entre si', async () => {
    const organizacaoId = await criarEmpresa();
    for (const tipo of ['caixa', 'caixa', 'gateway', 'gateway', 'aplicacao', 'aplicacao']) {
      await expect(inserirConta({ organizacaoId, tipo })).resolves.toBeTypeOf('string');
    }
  });
});

describe('contas_financeiras: RLS e GRANTs (zflow_app)', () => {
  it('Núcleo: usuário da empresa A não lê, não grava nem altera conta da empresa B', async () => {
    const empresaA = await criarEmpresa();
    const empresaB = await criarEmpresa();
    const deA = await inserirConta({ organizacaoId: empresaA });
    const deB = await inserirConta({ organizacaoId: empresaB });
    const comoA = { organizacaoId: empresaA };

    expect(await contarComo(comoA, empresaB)).toBe(0);
    expect(await contarComo(comoA, empresaA)).toBe(1);
    const vista = await comoApp(comoA, async (c) =>
      c.query(`select 1 from contas_financeiras where id = $1`, [deB]),
    );
    expect(vista.rowCount).toBe(0);
    await expect(
      comoApp(comoA, async (c) => inserirConta({ organizacaoId: empresaB }, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    const alterados = await comoApp(comoA, async (c) =>
      c.query(`update contas_financeiras set versao = versao + 1, saldo_atual = 1 where id = $1`, [deB]),
    );
    expect(alterados.rowCount).toBe(0);
    expect(await saldosDe(deB)).toEqual({ saldo_inicial: '0.00', saldo_atual: '0.00' });
    await expect(
      comoApp(comoA, async (c) => inserirConta({ organizacaoId: empresaA }, c)),
    ).resolves.toBeTypeOf('string');
    const proprios = await comoApp(comoA, async (c) =>
      c.query(`update contas_financeiras set versao = versao + 1 where id = $1`, [deA]),
    );
    expect(proprios.rowCount).toBe(1);
  });

  it('sem empresa no contexto devolve 0 linhas e recusa INSERT', async () => {
    const organizacaoId = await criarEmpresa();
    await inserirConta({ organizacaoId });
    expect(await contarComo({}, organizacaoId)).toBe(0);
    await expect(comoApp({}, async (c) => inserirConta({ organizacaoId }, c))).rejects.toMatchObject(
      SEM_PERMISSAO,
    );
  });

  it('D48: admin (suporte) lê as contas da empresa, mas não grava nem altera', async () => {
    const organizacaoId = await criarEmpresa();
    const conta = await inserirConta({ organizacaoId });
    expect(await contarComo({ admin: true }, organizacaoId)).toBe(1);
    await expect(
      comoApp({ admin: true }, async (c) => inserirConta({ organizacaoId }, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    const alterados = await comoApp({ admin: true }, async (c) =>
      c.query(`update contas_financeiras set versao = versao + 1 where id = $1`, [conta]),
    );
    expect(alterados.rowCount).toBe(0);
    expect(await contarComo({ admin: true }, organizacaoId)).toBe(1);
  });

  it('sistema lê, grava e altera contas de qualquer empresa', async () => {
    const organizacaoId = await criarEmpresa();
    const conta = await inserirConta({ organizacaoId });
    await expect(
      comoApp({ sistema: true }, async (c) => inserirConta({ organizacaoId }, c)),
    ).resolves.toBeTypeOf('string');
    const alterados = await comoApp({ sistema: true }, async (c) =>
      c.query(`update contas_financeiras set versao = versao + 1 where id = $1`, [conta]),
    );
    expect(alterados.rowCount).toBe(1);
    expect(await contarComo({ sistema: true }, organizacaoId)).toBe(2);
  });

  it.each<ContextoApp>([{ somenteLeitura: true }, { sistema: true, somenteLeitura: true }])(
    'somente leitura (%o, com a empresa) lê, mas não grava nem altera',
    async (extra) => {
      const organizacaoId = await criarEmpresa();
      const conta = await inserirConta({ organizacaoId });
      const leitura = { organizacaoId, ...extra };
      expect(await contarComo(leitura, organizacaoId)).toBe(1);
      await expect(comoApp(leitura, async (c) => inserirConta({ organizacaoId }, c))).rejects.toMatchObject(
        SEM_PERMISSAO,
      );
      await expect(
        comoApp(leitura, async (c) =>
          c.query(`update contas_financeiras set versao = 2 where id = $1`, [conta]),
        ),
      ).rejects.toMatchObject(SEM_PERMISSAO);
    },
  );

  it('DELETE como zflow_app é recusado (42501) em todos os contextos', async () => {
    const organizacaoId = await criarEmpresa();
    const conta = await inserirConta({ organizacaoId });
    const contextos: ContextoApp[] = [
      { organizacaoId },
      { admin: true },
      { sistema: true },
      { organizacaoId, admin: true, sistema: true },
    ];
    for (const contexto of contextos) {
      await expect(
        comoApp(contexto, async (c) => c.query(`delete from contas_financeiras where id = $1`, [conta])),
      ).rejects.toMatchObject(SEM_PERMISSAO);
    }
    expect(await contarComo({ sistema: true }, organizacaoId)).toBe(1);
  });

  it.each([
    ['organizacao_id', 'organizacao_id = organizacao_id'],
    ['created_at', 'created_at = now()'],
    ['id', 'id = id'],
  ])('sem GRANT de UPDATE em %s (42501), nem para o sistema', async (_coluna, atribuicao) => {
    const organizacaoId = await criarEmpresa();
    const conta = await inserirConta({ organizacaoId });
    for (const contexto of [{ organizacaoId }, { sistema: true }]) {
      await expect(
        comoApp(contexto, async (c) =>
          c.query(`update contas_financeiras set ${atribuicao} where id = $1`, [conta]),
        ),
      ).rejects.toMatchObject(SEM_PERMISSAO);
    }
  });

  it('organizacao_id não muda de empresa nem pela tentativa da própria empresa (42501)', async () => {
    const organizacaoId = await criarEmpresa();
    const conta = await inserirConta({ organizacaoId });
    await expect(
      comoApp({ organizacaoId }, async (c) =>
        c.query(`update contas_financeiras set organizacao_id = $2 where id = $1`, [conta, randomUUID()]),
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
  });

  it('as colunas que mudam (nome, trio, saldos, ativo, versão) são alteráveis pela empresa', async () => {
    const organizacaoId = await criarEmpresa();
    const conta = await inserirConta({ organizacaoId, tipo: 'banco', ...TRIO, saldoInicial: '10.00' });
    const alterados = await comoApp({ organizacaoId }, async (c) =>
      c.query(
        `update contas_financeiras
            set nome = 'Renomeada', tipo = 'gateway', banco_codigo = null, agencia = null, conta = null,
                saldo_inicial = -1500.00, data_saldo_inicial = date '2026-02-01',
                saldo_atual = saldo_atual + (-1500.00 - saldo_inicial),
                ativo = false, versao = versao + 1, updated_at = now()
          where id = $1`,
        [conta],
      ),
    );
    expect(alterados.rowCount).toBe(1);
    expect(await saldosDe(conta)).toEqual({ saldo_inicial: '-1500.00', saldo_atual: '-1500.00' });
  });
});
