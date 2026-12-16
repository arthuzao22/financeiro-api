// S3.1 · migration 04 cadastros (docs/04 P10, D24, D43): pessoas (papel, documento único por
// empresa, documento coerente com PF/PJ, dados bancários só cifrados), RLS e GRANTs das tabelas da
// empresa com o usuário da aplicação (zflow_app) e o modelo Zanart só para a plataforma. S3.6
// (migration 05): contas_financeiras entra nas tabelas da empresa; pessoas e centros_custo deixam
// de aceitar escrita do admin; dados bancários no formato exato do CifradorAesGcm.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { Banco } from '../banco.js';
import {
  comoApp,
  type ContextoApp,
  criarEmpresa,
  dono,
  encerrarPools,
  inserirAnalitica,
  inserirCategoria,
  inserirCategoriaDoModelo,
  inserirCentro,
  inserirConta,
  inserirLinha,
  inserirLinhaDoModelo,
  inserirPessoa,
} from './cenario-de-cadastros.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');

afterAll(async () => {
  await banco.encerrar();
  await encerrarPools();
});

const TABELAS_DA_EMPRESA = ['linhas_dre', 'categorias', 'centros_custo', 'pessoas', 'contas_financeiras'];
/** Tabelas em que a plataforma (admin) lê, mas não grava (S3.6, D48). */
const SO_LEITURA_DO_ADMIN = ['centros_custo', 'pessoas', 'contas_financeiras'];
const recusa = (constraint: string): object => ({ code: '23514', constraint });
const SEM_PERMISSAO = { code: '42501' };
/** Formato do CifradorAesGcm: base64url sem '=', IV de 16 caracteres e tag de 22. */
const IV = 'AAAAAAAAAAAAAAAA';
const TAG = 'AAAAAAAAAAAAAAAAAAAAAA';
const CIFRADO = `v1:${IV}:${TAG}:ZGFkbw`;

/** Uma linha de cada tabela da empresa, criada pelo dono. */
async function umaDeCada(organizacaoId: string): Promise<Record<string, string>> {
  return {
    linhas_dre: await inserirLinha({ organizacaoId }),
    categorias: await inserirCategoria({ organizacaoId }),
    centros_custo: await inserirCentro({ organizacaoId }),
    pessoas: await inserirPessoa({ organizacaoId }),
    contas_financeiras: await inserirConta({ organizacaoId }),
  };
}

/** INSERT de uma linha de `tabela` para a empresa, pelo executor dado. */
async function inserirNa(tabela: string, organizacaoId: string, conexao: pg.PoolClient): Promise<string> {
  const insercoes: Record<string, () => Promise<string>> = {
    linhas_dre: async () => inserirLinha({ organizacaoId }, conexao),
    categorias: async () => inserirCategoria({ organizacaoId }, conexao),
    centros_custo: async () => inserirCentro({ organizacaoId }, conexao),
    pessoas: async () => inserirPessoa({ organizacaoId }, conexao),
    contas_financeiras: async () => inserirConta({ organizacaoId }, conexao),
  };
  const inserir = insercoes[tabela];
  if (inserir === undefined) throw new Error(`tabela sem inserção: ${tabela}`);
  return inserir();
}

async function contarComo(contexto: ContextoApp, tabela: string, organizacaoId: string): Promise<number> {
  const { rows } = await comoApp(contexto, async (c) =>
    c.query<{ n: number }>(`select count(*)::int as n from ${tabela} where organizacao_id = $1`, [
      organizacaoId,
    ]),
  );
  return rows[0]?.n ?? -1;
}

describe('cadastros: pessoas', () => {
  it('Núcleo: pessoa pode ser cliente e fornecedor ao mesmo tempo', async () => {
    const organizacaoId = await criarEmpresa();
    await expect(inserirPessoa({ organizacaoId, ehCliente: true, ehFornecedor: true })).resolves.toBeTypeOf(
      'string',
    );
    await expect(inserirPessoa({ organizacaoId, ehCliente: false, ehFornecedor: true })).resolves.toBeTypeOf(
      'string',
    );
  });

  it('pessoa que não é cliente nem fornecedor é recusada (pessoas_papel_ck)', async () => {
    const organizacaoId = await criarEmpresa();
    await expect(
      inserirPessoa({ organizacaoId, ehCliente: false, ehFornecedor: false }),
    ).rejects.toMatchObject(recusa('pessoas_papel_ck'));
  });

  it('Núcleo: CPF/CNPJ único por empresa, inclusive com a existente inativa (23505)', async () => {
    const organizacaoId = await criarEmpresa();
    await inserirPessoa({ organizacaoId, documento: '11222333000181', ativo: false });
    await expect(inserirPessoa({ organizacaoId, documento: '11222333000181' })).rejects.toMatchObject({
      code: '23505',
      constraint: 'pessoas_documento_uk',
    });
    await inserirPessoa({ organizacaoId, tipoPessoa: 'pf', documento: '52998224725' });
    await expect(
      inserirPessoa({ organizacaoId, tipoPessoa: 'pf', documento: '52998224725' }),
    ).rejects.toMatchObject({ code: '23505', constraint: 'pessoas_documento_uk' });
  });

  it('Núcleo: o mesmo CNPJ em outra empresa é aceito; duas pessoas sem documento também', async () => {
    const organizacaoId = await criarEmpresa();
    await inserirPessoa({ organizacaoId, documento: '11222333000181' });
    await expect(
      inserirPessoa({ organizacaoId: await criarEmpresa(), documento: '11222333000181' }),
    ).resolves.toBeTypeOf('string');
    await inserirPessoa({ organizacaoId, documento: null });
    await expect(inserirPessoa({ organizacaoId, documento: null })).resolves.toBeTypeOf('string');
  });

  it('documento com máscara, PF com 14 dígitos e PJ com 11 são recusados; CNPJ alfanumérico aceito', async () => {
    const organizacaoId = await criarEmpresa();
    const invalidos = [
      { tipoPessoa: 'pj', documento: '11.222.333/0001-81' },
      { tipoPessoa: 'pf', documento: '529.982.247-25' },
      { tipoPessoa: 'pf', documento: '11222333000181' },
      { tipoPessoa: 'pj', documento: '52998224725' },
      { tipoPessoa: 'pj', documento: '12abc34501de35' },
      { tipoPessoa: 'pj', documento: '12ABC34501DEAB' },
    ];
    for (const dados of invalidos) {
      await expect(inserirPessoa({ organizacaoId, ...dados })).rejects.toMatchObject(
        recusa('pessoas_documento_ck'),
      );
    }
    await expect(inserirPessoa({ organizacaoId, documento: '12ABC34501DE35' })).resolves.toBeTypeOf('string');
    await expect(inserirPessoa({ organizacaoId, tipoPessoa: 'outro' })).rejects.toMatchObject(
      recusa('pessoas_tipo_pessoa_ck'),
    );
  });

  it('dados bancários em claro são recusados; no formato do cifrador (v1:iv:tag:dado) aceitos', async () => {
    const organizacaoId = await criarEmpresa();
    const emClaro = ['{"banco":"001","agencia":"1234","conta":"56789-0"}', 'pix@exemplo.com', 'v1:a:b'];
    for (const dadosBancarios of emClaro) {
      await expect(inserirPessoa({ organizacaoId, dadosBancarios })).rejects.toMatchObject(
        recusa('pessoas_dados_bancarios_ck'),
      );
    }
    await expect(inserirPessoa({ organizacaoId, dadosBancarios: CIFRADO })).resolves.toBeTypeOf('string');
    await expect(
      inserirPessoa({ organizacaoId, dadosBancarios: `v1:aB-_09zZaB-_09zZ:${'x_-Y'.repeat(5)}Q9:a-b_C` }),
    ).resolves.toBeTypeOf('string');
  });

  it('S3.6: dados bancários fora do formato exato do cifrador são recusados', async () => {
    const organizacaoId = await criarEmpresa();
    const foraDoFormato = [
      'v1:aXY=:dGFn:ZGFkbw==',
      `v1:${IV}:${TAG}:ZGFkbw==`,
      `v1:${IV}:${TAG}:ZGF+kw`,
      `v1:${IV}:${TAG}:ZGF/kw`,
      `v1:AAAAAAAAAAAAAAA=:${TAG}:ZGFkbw`,
      `v1:AAAAAAAAAAAAAAA+:${TAG}:ZGFkbw`,
      `v1:${IV}:AAAAAAAAAAAAAAAAAAAAA/:ZGFkbw`,
      `v1:AAAAAAAAAAAAAAA:${TAG}:ZGFkbw`,
      `v1:AAAAAAAAAAAAAAAAA:${TAG}:ZGFkbw`,
      `v1:${IV}:AAAAAAAAAAAAAAAAAAAAA:ZGFkbw`,
      `v1:${IV}:AAAAAAAAAAAAAAAAAAAAAAA:ZGFkbw`,
      `v1:${IV}:${TAG}:`,
      `v2:${IV}:${TAG}:ZGFkbw`,
      `v1:${IV}:${TAG}:ZGFkbw:extra`,
      ` v1:${IV}:${TAG}:ZGFkbw`,
      `v1:${IV}:${TAG}:ZGFkbw\n`,
    ];
    for (const dadosBancarios of foraDoFormato) {
      await expect(inserirPessoa({ organizacaoId, dadosBancarios })).rejects.toMatchObject(
        recusa('pessoas_dados_bancarios_ck'),
      );
    }
  });

  it('UF fora do formato (minúscula, dígito) é recusada; SP aceita', async () => {
    const organizacaoId = await criarEmpresa();
    for (const uf of ['sp', 'S1']) {
      await expect(inserirPessoa({ organizacaoId, uf })).rejects.toMatchObject(recusa('pessoas_uf_ck'));
    }
    await expect(inserirPessoa({ organizacaoId, uf: 'SP' })).resolves.toBeTypeOf('string');
  });
});

describe('cadastros: chaves estrangeiras compostas (mesma empresa)', () => {
  it('categoria com pai ou linha da DRE de outra empresa é recusada (23503)', async () => {
    const empresaA = await criarEmpresa();
    const empresaB = await criarEmpresa();
    const paiDeB = await inserirCategoria({ organizacaoId: empresaB });
    const linhaDeB = await inserirLinha({ organizacaoId: empresaB });
    await expect(inserirCategoria({ organizacaoId: empresaA, paiId: paiDeB })).rejects.toMatchObject({
      code: '23503',
      constraint: 'categorias_pai_fk',
    });
    await expect(inserirAnalitica({ organizacaoId: empresaA, linhaDreId: linhaDeB })).rejects.toMatchObject({
      code: '23503',
      constraint: 'categorias_linha_dre_fk',
    });
  });

  it('centro de custo com pai de outra empresa é recusado (23503)', async () => {
    const paiDeB = await inserirCentro({ organizacaoId: await criarEmpresa() });
    await expect(inserirCentro({ organizacaoId: await criarEmpresa(), paiId: paiDeB })).rejects.toMatchObject(
      {
        code: '23503',
        constraint: 'centros_custo_pai_fk',
      },
    );
  });
});

describe('cadastros: RLS e GRANTs das tabelas da empresa (zflow_app)', () => {
  it.each(TABELAS_DA_EMPRESA)(
    'Núcleo: usuário da empresa A não lê nem grava nada da empresa B (%s)',
    async (tabela) => {
      const empresaA = await criarEmpresa();
      const empresaB = await criarEmpresa();
      const deA = await umaDeCada(empresaA);
      const deB = await umaDeCada(empresaB);
      const comoA = { organizacaoId: empresaA };

      expect(await contarComo(comoA, tabela, empresaB)).toBe(0);
      expect(await contarComo(comoA, tabela, empresaA)).toBe(1);
      await expect(comoApp(comoA, async (c) => inserirNa(tabela, empresaB, c))).rejects.toMatchObject(
        SEM_PERMISSAO,
      );
      const alterados = await comoApp(comoA, async (c) =>
        c.query(`update ${tabela} set versao = versao + 1 where id = $1`, [deB[tabela]]),
      );
      expect(alterados.rowCount).toBe(0);
      await expect(
        comoApp(comoA, async (c) =>
          c.query(`update ${tabela} set organizacao_id = $2 where id = $1`, [deA[tabela], empresaB]),
        ),
      ).rejects.toMatchObject(SEM_PERMISSAO);
      await expect(comoApp(comoA, async (c) => inserirNa(tabela, empresaA, c))).resolves.toBeTypeOf('string');
    },
  );

  it.each(TABELAS_DA_EMPRESA)(
    'sem empresa no contexto, %s devolve 0 linhas e recusa INSERT',
    async (tabela) => {
      const organizacaoId = await criarEmpresa();
      await umaDeCada(organizacaoId);
      expect(await contarComo({}, tabela, organizacaoId)).toBe(0);
      await expect(comoApp({}, async (c) => inserirNa(tabela, organizacaoId, c))).rejects.toMatchObject(
        SEM_PERMISSAO,
      );
    },
  );

  it.each(TABELAS_DA_EMPRESA)('somente leitura lê, mas não grava nem altera %s', async (tabela) => {
    const organizacaoId = await criarEmpresa();
    const linhas = await umaDeCada(organizacaoId);
    const leitura = { organizacaoId, somenteLeitura: true };
    expect(await contarComo(leitura, tabela, organizacaoId)).toBe(1);
    await expect(comoApp(leitura, async (c) => inserirNa(tabela, organizacaoId, c))).rejects.toMatchObject(
      SEM_PERMISSAO,
    );
    await expect(
      comoApp(leitura, async (c) =>
        c.query(`update ${tabela} set versao = 2 where id = $1`, [linhas[tabela]]),
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
  });

  it('suporte da plataforma (comSuporte) lê as categorias da empresa, mas não grava', async () => {
    const organizacaoId = await criarEmpresa();
    const categoria = await inserirCategoria({ organizacaoId });
    const semAuditoria = async (): Promise<void> => Promise.resolve();
    const vistas = await banco.comSuporte(
      { usuarioId: randomUUID() },
      semAuditoria,
      async (tx) =>
        tx.$queryRaw<
          { n: number }[]
        >`select count(*)::int as n from categorias where id = ${categoria}::uuid`,
    );
    expect(vistas[0]?.n).toBe(1);
    await expect(
      banco.comSuporte(
        { usuarioId: randomUUID() },
        semAuditoria,
        async (tx) => tx.$executeRaw`update categorias set nome = 'Suporte' where id = ${categoria}::uuid`,
      ),
    ).rejects.toThrow(/read-only|25006/i);
  });

  it.each(TABELAS_DA_EMPRESA)(
    'DELETE como zflow_app é recusado em %s (42501), até no admin',
    async (tabela) => {
      const organizacaoId = await criarEmpresa();
      const linhas = await umaDeCada(organizacaoId);
      for (const contexto of [{ organizacaoId }, { admin: true }, { sistema: true }]) {
        await expect(
          comoApp(contexto, async (c) => c.query(`delete from ${tabela} where id = $1`, [linhas[tabela]])),
        ).rejects.toMatchObject(SEM_PERMISSAO);
      }
    },
  );

  it.each(SO_LEITURA_DO_ADMIN)(
    'D48: admin (suporte) lê %s da empresa, mas não grava nem altera',
    async (tabela) => {
      const organizacaoId = await criarEmpresa();
      const linhas = await umaDeCada(organizacaoId);
      expect(await contarComo({ admin: true }, tabela, organizacaoId)).toBe(1);
      await expect(
        comoApp({ admin: true }, async (c) => inserirNa(tabela, organizacaoId, c)),
      ).rejects.toMatchObject(SEM_PERMISSAO);
      const alterados = await comoApp({ admin: true }, async (c) =>
        c.query(`update ${tabela} set versao = versao + 1 where id = $1`, [linhas[tabela]]),
      );
      expect(alterados.rowCount).toBe(0);
      const { rows } = await dono.query<{ versao: number }>(`select versao from ${tabela} where id = $1`, [
        linhas[tabela],
      ]);
      expect(rows[0]?.versao).toBe(1);
    },
  );

  it.each(TABELAS_DA_EMPRESA)('sistema lê, grava e altera %s de qualquer empresa', async (tabela) => {
    const organizacaoId = await criarEmpresa();
    const linhas = await umaDeCada(organizacaoId);
    await expect(
      comoApp({ sistema: true }, async (c) => inserirNa(tabela, organizacaoId, c)),
    ).resolves.toBeTypeOf('string');
    const alterados = await comoApp({ sistema: true }, async (c) =>
      c.query(`update ${tabela} set versao = versao + 1 where id = $1`, [linhas[tabela]]),
    );
    expect(alterados.rowCount).toBe(1);
    expect(await contarComo({ sistema: true }, tabela, organizacaoId)).toBe(2);
  });

  it('admin e sistema leem e gravam nas tabelas da empresa', async () => {
    const organizacaoId = await criarEmpresa();
    for (const contexto of [{ admin: true }, { sistema: true }]) {
      await expect(
        comoApp(contexto, async (c) => inserirCategoria({ organizacaoId }, c)),
      ).resolves.toBeTypeOf('string');
    }
    expect(await contarComo({ admin: true }, 'categorias', organizacaoId)).toBe(2);
  });
});

/** Códigos que o cenário dá às linhas e categorias de teste (`randomUUID`): o modelo real não os usa. */
const CODIGO_DE_TESTE = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

describe('cadastros: modelo Zanart (modelo_linhas_dre e modelo_categorias)', () => {
  // O modelo é global (S3.2 lê e troca o modelo inteiro): tira o que estes testes gravaram nele.
  afterAll(async () => {
    await dono.query(`delete from modelo_categorias where codigo ~ $1`, [CODIGO_DE_TESTE]);
    await dono.query(`delete from modelo_linhas_dre where codigo ~ $1`, [CODIGO_DE_TESTE]);
  });

  it('a empresa não lê o modelo (0 linhas), não grava nem apaga', async () => {
    const comoEmpresa = { organizacaoId: await criarEmpresa() };
    const linha = await inserirLinhaDoModelo();
    const categoria = await inserirCategoriaDoModelo({ natureza: 'receita' });
    const vistas = await comoApp(comoEmpresa, async (c) => ({
      linhas: (await c.query(`select 1 from modelo_linhas_dre where id = $1`, [linha])).rowCount,
      categorias: (await c.query(`select 1 from modelo_categorias where id = $1`, [categoria])).rowCount,
      apagadas: (await c.query(`delete from modelo_categorias where id = $1`, [categoria])).rowCount,
    }));
    expect(vistas).toEqual({ linhas: 0, categorias: 0, apagadas: 0 });
    await expect(comoApp(comoEmpresa, async (c) => inserirLinhaDoModelo({}, c))).rejects.toMatchObject(
      SEM_PERMISSAO,
    );
    await expect(comoApp(comoEmpresa, async (c) => inserirCategoriaDoModelo({}, c))).rejects.toMatchObject(
      SEM_PERMISSAO,
    );
  });

  it.each([{ admin: true }, { sistema: true }])(
    'a plataforma (%o) grava, lê e apaga o modelo',
    async (contexto) => {
      const resultado = await comoApp(contexto, async (c) => {
        const linha = await inserirLinhaDoModelo({}, c);
        const pai = await inserirCategoriaDoModelo({ natureza: 'receita' }, c);
        const filha = await inserirCategoriaDoModelo(
          { natureza: 'receita', paiId: pai, analitica: true, linhaDreId: linha },
          c,
        );
        const lidas = (
          await c.query(`select 1 from modelo_categorias where id = any($1::uuid[])`, [[pai, filha]])
        ).rowCount;
        const apagadas = (
          await c.query(`delete from modelo_categorias where id = any($1::uuid[])`, [[filha, pai]])
        ).rowCount;
        const linhaApagada = (await c.query(`delete from modelo_linhas_dre where id = $1`, [linha])).rowCount;
        return { lidas, apagadas, linhaApagada };
      });
      expect(resultado).toEqual({ lidas: 2, apagadas: 2, linhaApagada: 1 });
    },
  );

  it('zflow_app não altera o modelo (sem GRANT de UPDATE, 42501), nem como admin', async () => {
    const categoria = await inserirCategoriaDoModelo({});
    const linha = await inserirLinhaDoModelo();
    await expect(
      comoApp({ admin: true }, async (c) =>
        c.query(`update modelo_categorias set nome = 'X' where id = $1`, [categoria]),
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
    await expect(
      comoApp({ admin: true }, async (c) =>
        c.query(`update modelo_linhas_dre set nome = 'X' where id = $1`, [linha]),
      ),
    ).rejects.toMatchObject(SEM_PERMISSAO);
  });

  it('admin em somente leitura não grava no modelo', async () => {
    await expect(
      comoApp({ admin: true, somenteLeitura: true }, async (c) => inserirLinhaDoModelo({}, c)),
    ).rejects.toMatchObject(SEM_PERMISSAO);
  });

  it('modelo_categorias: linha da DRE obrigatória na analítica não patrimonial e só do tipo soma', async () => {
    await expect(inserirCategoriaDoModelo({ natureza: 'custo', analitica: true })).rejects.toMatchObject(
      recusa('modelo_categorias_linha_dre_ck'),
    );
    await expect(inserirCategoriaDoModelo({ natureza: 'patrimonial', analitica: true })).resolves.toBeTypeOf(
      'string',
    );
    const subtotal = await inserirLinhaDoModelo({ tipo: 'subtotal' });
    await expect(
      inserirCategoriaDoModelo({ natureza: 'custo', analitica: true, linhaDreId: subtotal }),
    ).rejects.toMatchObject(recusa('modelo_categorias_linha_dre_soma'));
    await expect(inserirLinhaDoModelo({ tipo: 'soma', sinal: null })).rejects.toMatchObject(
      recusa('modelo_linhas_dre_sinal_ck'),
    );
  });

  it('modelo_categorias: ciclo num INSERT de várias linhas, pai analítico e natureza diferente recusados', async () => {
    const [x, y] = [randomUUID(), randomUUID()];
    await expect(
      dono.query(
        `insert into modelo_categorias (id, codigo, nome, pai_id, natureza, analitica)
         values ($1, $3, 'X', $2, 'despesa', false), ($2, $4, 'Y', $1, 'despesa', false)`,
        [x, y, randomUUID(), randomUUID()],
      ),
    ).rejects.toMatchObject(recusa('modelo_categorias_sem_ciclo'));
    const analitico = await inserirCategoriaDoModelo({ natureza: 'patrimonial', analitica: true });
    await expect(
      inserirCategoriaDoModelo({ natureza: 'patrimonial', paiId: analitico }),
    ).rejects.toMatchObject(recusa('modelo_categorias_pai_sintetico'));
    const pai = await inserirCategoriaDoModelo({ natureza: 'receita' });
    await expect(inserirCategoriaDoModelo({ natureza: 'despesa', paiId: pai })).rejects.toMatchObject(
      recusa('modelo_categorias_mesma_natureza'),
    );
  });
});
