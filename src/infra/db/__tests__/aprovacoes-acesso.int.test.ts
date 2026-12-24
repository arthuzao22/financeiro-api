// S5.2 · migrations 07 e 07b (docs/04 P12; docs/02 §5): RLS das 4 tabelas (a empresa A não lê nem
// grava B; o admin só lê; somente leitura não grava), GRANT por coluna e sem DELETE (só regra_niveis)
// e o catálogo dos gatilhos (SECURITY DEFINER fora do alcance da aplicação, conferências no COMMIT).
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { type Cena, cenaDeAprovacao, cenaRejeitada, RLS, SEM_GRANT, sessaoDe } from './cena-de-aprovacao.js';
import { inserirRegra, inserirSolicitacao, porPapel } from './cenario-de-aprovacoes.js';
import { comoApp, type ContextoApp, dono, encerrarPools, type Executor } from './cenario-de-cadastros.js';
import { inserirTituloDa } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

const TABELAS = ['regras_aprovacao', 'regra_niveis', 'solicitacoes_aprovacao', 'aprovacao_decisoes'] as const;

/** Linhas da empresa em cada tabela, vistas no contexto. */
async function vistas(contexto: ContextoApp, organizacaoId: string): Promise<number[]> {
  return comoApp(contexto, async (c) => {
    const totais: number[] = [];
    for (const tabela of TABELAS) {
      const { rows } = await c.query<{ n: number }>(
        `select count(*)::int as n from ${tabela} where organizacao_id = $1`,
        [organizacaoId],
      );
      totais.push(rows[0]?.n ?? -1);
    }
    return totais;
  });
}

/** Contextos que não podem gravar na empresa da cena. */
async function semEscrita(c: Cena): Promise<readonly (readonly [string, ContextoApp])[]> {
  const outra = await cenaRejeitada();
  return [
    ['outra empresa', sessaoDe(outra, outra.usuarioId)],
    ['somente leitura', sessaoDe(c, c.usuarioId, { somenteLeitura: true })],
    ['suporte (admin)', { admin: true, usuarioId: outra.usuarioId }],
    ['suporte na empresa', { admin: true, organizacaoId: c.organizacaoId, somenteLeitura: true }],
    ['sistema em somente leitura', { sistema: true, somenteLeitura: true }],
    ['sem contexto', {}],
  ];
}

/** Quantas linhas o comando mudou; recusa da RLS conta como 0. */
async function mudadas(contexto: ContextoApp, sql: string, id: string): Promise<number | null> {
  try {
    return (await comoApp(contexto, async (c) => c.query(sql, [id]))).rowCount;
  } catch (erro) {
    if (RLS.test(String(erro))) return 0;
    throw erro;
  }
}

describe('RLS das 4 tabelas', () => {
  it('a empresa lê as suas; outra empresa e sem contexto leem 0; suporte, sistema e somente leitura leem', async () => {
    const a = await cenaRejeitada();
    const b = await cenaRejeitada();
    const cheia = [1, 2, 1, 1];
    expect(await vistas(sessaoDe(a, a.davi), a.organizacaoId)).toEqual(cheia);
    expect(await vistas(sessaoDe(b, b.davi), a.organizacaoId)).toEqual([0, 0, 0, 0]);
    expect(await vistas({}, a.organizacaoId)).toEqual([0, 0, 0, 0]);
    for (const contexto of [
      { admin: true },
      { sistema: true },
      sessaoDe(a, a.davi, { somenteLeitura: true }),
    ]) {
      expect(await vistas(contexto, a.organizacaoId)).toEqual(cheia);
    }
  });

  it('INSERT de regra, nível e solicitação na empresa A → RLS para quem não grava', async () => {
    const a = await cenaDeAprovacao();
    const { organizacaoId } = a;
    const tituloId = await inserirTituloDa(a);
    const niveis = [porPapel(1, 1, 'aprovador')];
    const insercoes = [
      async (c: Executor): Promise<unknown> => inserirRegra({ organizacaoId, niveis }, c),
      async (c: Executor): Promise<unknown> => inserirSolicitacao({ ...a, tituloId, motivo: 'alteracao' }, c),
      async (c: Executor): Promise<unknown> =>
        c.query(
          `insert into regra_niveis (id, organizacao_id, regra_id, ordem, aprovacoes_minimas, aprovadores_papel)
           values ($1, $2, $3, 3, 1, 'operador')`,
          [randomUUID(), organizacaoId, a.regra.id],
        ),
    ];
    for (const [quem, contexto] of await semEscrita(a)) {
      for (const inserir of insercoes) {
        await expect(comoApp(contexto, inserir), quem).rejects.toThrow(RLS);
      }
    }
  });

  it('UPDATE e DELETE na empresa A não mudam nada para quem não grava; a empresa e o sistema gravam', async () => {
    const a = await cenaDeAprovacao();
    const comandos: readonly (readonly [string, string])[] = [
      ['update regras_aprovacao set versao = versao + 1 where id = $1', a.regra.id],
      ['update solicitacoes_aprovacao set versao = versao + 1 where id = $1', a.solicitacaoId],
      ['delete from regra_niveis where ordem = 2 and regra_id = $1', a.regra.id],
    ];
    for (const [quem, contexto] of await semEscrita(a)) {
      for (const [sql, id] of comandos) {
        expect(await mudadas(contexto, sql, id), `${quem}: ${sql}`).toBe(0);
      }
    }
    const { rows } = await dono.query(
      `select r.versao as regra, s.versao as solicitacao from regras_aprovacao r
         join solicitacoes_aprovacao s on s.regra_id = r.id where r.id = $1`,
      [a.regra.id],
    );
    expect(rows).toEqual([{ regra: 1, solicitacao: 1 }]);
    const escrita = comandos.slice(0, 2);
    for (const contexto of [sessaoDe(a, a.usuarioId), { sistema: true }]) {
      for (const [sql, id] of escrita) expect(await mudadas(contexto, sql, id)).toBe(1);
    }
    expect(await mudadas(sessaoDe(a, a.usuarioId), comandos[2]?.[0] ?? '', a.regra.id)).toBe(1);
  });
});

describe('GRANT de zflow_app', () => {
  it('sem DELETE nem TRUNCATE (só DELETE nos níveis); UPDATE só nas colunas que mudam', async () => {
    const { rows } = await dono.query(
      `select t.nome,
              has_table_privilege('zflow_app', t.nome, 'DELETE') as apaga,
              has_table_privilege('zflow_app', t.nome, 'TRUNCATE') as trunca,
              array(select a.attname::text from pg_attribute a
                     where a.attrelid = t.nome::regclass and a.attnum > 0 and not a.attisdropped
                       and has_column_privilege('zflow_app', t.nome, a.attname, 'UPDATE')
                     order by 1) as colunas
         from unnest($1::text[]) with ordinality as t(nome, i) order by t.i`,
      [TABELAS],
    );
    const daRegra = [
      'ativo',
      'categoria_ids',
      'centro_custo_ids',
      'nome',
      'prioridade',
      'updated_at',
      'valor_maximo',
      'valor_minimo',
      'versao',
    ];
    const daSolicitacao = ['nivel_atual', 'status', 'updated_at', 'versao'];
    expect(rows).toEqual([
      { nome: 'regras_aprovacao', apaga: false, trunca: false, colunas: daRegra },
      { nome: 'regra_niveis', apaga: true, trunca: false, colunas: [] },
      { nome: 'solicitacoes_aprovacao', apaga: false, trunca: false, colunas: daSolicitacao },
      { nome: 'aprovacao_decisoes', apaga: false, trunca: false, colunas: [] },
    ]);
  });

  it.each(['regra_snapshot', 'regra_id', 'motivo', 'numero', 'titulo_id', 'organizacao_id'])(
    'A1: %s da solicitação não se altera pela aplicação',
    async (coluna) => {
      const c = await cenaDeAprovacao();
      await expect(
        comoApp(sessaoDe(c, c.usuarioId), async (x) =>
          x.query(`update solicitacoes_aprovacao set ${coluna} = ${coluna} where id = $1`, [c.solicitacaoId]),
        ),
      ).rejects.toThrow(SEM_GRANT);
    },
  );

  it.each(['regras_aprovacao', 'solicitacoes_aprovacao', 'aprovacao_decisoes'])(
    'DELETE em %s → recusado',
    async (tabela) => {
      const c = await cenaDeAprovacao();
      await expect(
        comoApp(sessaoDe(c, c.usuarioId), async (x) =>
          x.query(`delete from ${tabela} where organizacao_id = $1`, [c.organizacaoId]),
        ),
      ).rejects.toThrow(SEM_GRANT);
    },
  );
});

describe('catálogo da 07b', () => {
  const FUNCOES = [
    'aprovacao_decisoes_segregar',
    'aprovacao_niveis_cumpridos',
    'regra_com_niveis',
    'regra_niveis_pessoas',
    'regras_aprovacao_referencias',
    'derrubar_tetos_de_encargos',
    'parcela_sem_excesso_pendente',
    'retrato_da_regra_valido',
    'solicitacoes_aprovacao_abrir',
    'solicitacoes_aprovacao_proteger',
    'titulo_aprovacao_coerente',
    'titulos_aprovacao',
  ];
  const AUXILIARES = ['aprovacao_niveis_cumpridos', 'derrubar_tetos_de_encargos', 'retrato_da_regra_valido'];

  it('zflow_app não executa nenhuma função; as de gatilho são SECURITY DEFINER; search_path fixo', async () => {
    const { rows } = await dono.query(
      `select proname::text as nome, prosecdef as definer,
              has_function_privilege('zflow_app', oid, 'EXECUTE') as app,
              proconfig = array['search_path=pg_catalog, public, pg_temp'] as caminho
         from pg_proc where proname = any($1::text[]) order by proname::text collate "C"`,
      [FUNCOES],
    );
    const esperado = FUNCOES.map((nome) => ({
      nome,
      definer: !AUXILIARES.includes(nome),
      app: false,
      caminho: true,
    }));
    expect(rows).toHaveLength(FUNCOES.length);
    expect(rows).toEqual(expect.arrayContaining(esperado));
  });

  it('as conferências do COMMIT são adiáveis e começam adiadas', async () => {
    const NOMES = [
      'parcelas_sem_excesso_pendente',
      'regra_niveis_contiguos',
      'regras_aprovacao_com_niveis',
      'solicitacoes_aprovacao_coerente',
      'titulos_aprovacao_coerente',
    ];
    const { rows } = await dono.query(
      `select tgname::text as nome, tgdeferrable as adiavel, tginitdeferred as adiado
         from pg_trigger where tgname = any($1::text[]) order by tgname::text collate "C"`,
      [NOMES],
    );
    expect(rows).toEqual(NOMES.map((nome) => ({ nome, adiavel: true, adiado: true })));
  });
});
