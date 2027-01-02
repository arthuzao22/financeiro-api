// S8.2 · migration 10 recorrencias: RLS entre empresas, GRANT por coluna, FKs compostas e imutabilidade nas
// quatro tabelas.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comoApp, type ContextoApp, dono, encerrarPools } from './cenario-de-cadastros.js';
import {
  type Alvo,
  type Colunas,
  criarEmpresaDeTitulos,
  criarRecorrencia,
  criarUsuario,
  type EmpresaDeTitulos,
  type Escrita,
  gerar,
  INICIO,
  inserirModelo,
  inserirRateioDe,
  inserirRecorrencia,
  inserirValorDe,
  mudando,
  registrarGeracao,
  sessaoDe,
  SISTEMA,
  situacaoDe,
} from './cenario-de-recorrencias.js';
import { inserirTituloDa } from './cenario-de-titulos.js';
import { recusaCom } from './cenario-do-livro.js';

const TABELAS = ['recorrencias', 'recorrencia_rateios', 'recorrencia_valores', 'recorrencia_geracoes'];
const RLS = recusaCom('42501', 'row-level security');
const SEM_GRANT = recusaCom('42501', 'permission denied');
const IMUTAVEL = recusaCom('42501', 'imutável');

let a: EmpresaDeTitulos;
let b: EmpresaDeTitulos;
let daB: Alvo;

beforeAll(async () => {
  a = await criarEmpresaDeTitulos();
  b = await criarEmpresaDeTitulos();
  daB = { e: b, id: await criarRecorrencia(b) };
  await gerar(daB, { data: INICIO, proxima: '2027-03-10' });
});
afterAll(async () => {
  await encerrarPools();
});

async function contarDaB(quem: ContextoApp, tabela: string): Promise<number> {
  const { rows } = await comoApp(quem, async (x) =>
    x.query<{ n: number }>(`select count(*)::int as n from ${tabela} where organizacao_id = $1`, [
      b.organizacaoId,
    ]),
  );
  return rows[0]?.n ?? -1;
}

const semEscrita = (): ContextoApp[] => [
  sessaoDe(a),
  { usuarioId: b.usuarioId },
  { admin: true, usuarioId: b.usuarioId },
  { ...sessaoDe(b), somenteLeitura: true },
];

describe('recorrências: RLS', () => {
  it.each(TABELAS)('%s: só a empresa, a plataforma e o sistema leem', async (tabela) => {
    expect(await contarDaB(sessaoDe(a), tabela)).toBe(0);
    expect(await contarDaB({}, tabela)).toBe(0);
    expect(await contarDaB(sessaoDe(b), tabela)).toBe(1);
    expect(await contarDaB({ admin: true }, tabela)).toBe(1);
    expect(await contarDaB(SISTEMA, tabela)).toBe(1);
  });

  it('outra empresa, sem empresa, plataforma e somente leitura não criam nem mexem nas partes', async () => {
    const valorNovo = { vigente_desde: '2027-06-10' };
    const escritas: Escrita[] = [
      async (x) => inserirRecorrencia(b, x),
      async (x) => inserirRateioDe(daB, x),
      async (x) => inserirValorDe(daB, x, valorNovo),
    ];
    for (const quem of semEscrita()) {
      for (const escrita of escritas) await expect(comoApp(quem, escrita)).rejects.toMatchObject(RLS);
    }
  });

  it('somente leitura não altera nem apaga; a plataforma não alcança nenhuma linha', async () => {
    const lendo = { ...sessaoDe(b), somenteLeitura: true };
    const admin = { admin: true, usuarioId: b.usuarioId };
    const semTitulo = await criarRecorrencia(b);
    const alteracoes: [string, string][] = [
      [`update recorrencias set descricao = 'X' where id = $1`, daB.id],
      [`update recorrencia_valores set valor = 1 where recorrencia_id = $1`, semTitulo],
    ];
    for (const [sql, id] of alteracoes) {
      await expect(comoApp(lendo, async (x) => x.query(sql, [id]))).rejects.toMatchObject(RLS);
      await expect(comoApp(admin, async (x) => x.query(sql, [id]))).resolves.toMatchObject({ rowCount: 0 });
    }
    const apagar: Escrita = async (x) =>
      x.query(`delete from recorrencia_rateios where recorrencia_id = $1`, [daB.id]);
    for (const quem of [lendo, admin]) {
      await expect(comoApp(quem, apagar)).resolves.toMatchObject({ rowCount: 0 });
    }
  });

  it('outra empresa não altera nem apaga: nenhuma linha é alcançada', async () => {
    expect(await comoApp(sessaoDe(a), mudando(daB.id, { status: 'pausada' }))).toBe(0);
    const apagar = `delete from recorrencia_rateios where recorrencia_id = $1`;
    expect((await comoApp(sessaoDe(a), async (x) => x.query(apagar, [daB.id]))).rowCount).toBe(0);
    const corrigir = `update recorrencia_valores set valor = 1 where recorrencia_id = $1`;
    expect((await comoApp(sessaoDe(a), async (x) => x.query(corrigir, [daB.id]))).rowCount).toBe(0);
    expect(await situacaoDe(daB.id)).toMatchObject({ status: 'ativa' });
  });

  it('quem cria é o usuário da sessão; o sistema não cria recorrência nem valor', async () => {
    const deOutro = { criado_por: a.usuarioId };
    const criando = comoApp(sessaoDe(b), async (x) => inserirModelo(b, x, deOutro));
    await expect(criando).rejects.toMatchObject(RLS);
    await expect(comoApp(SISTEMA, async (x) => inserirModelo(b, x))).rejects.toMatchObject(RLS);
    const outraPessoa = await criarUsuario();
    await comoApp(sessaoDe(b, outraPessoa), mudando(daB.id, { editores_sensiveis: [outraPessoa] }));
    const emNomeAlheio = comoApp(sessaoDe(b, outraPessoa), async (x) =>
      inserirValorDe(daB, x, { vigente_desde: '2027-07-10' }),
    );
    await expect(emNomeAlheio).rejects.toMatchObject(RLS);
  });

  it('a geração é só do sistema, nem quem criou a recorrência registra', async () => {
    const e = await criarEmpresaDeTitulos();
    const alvo = { e, id: await criarRecorrencia(e) };
    const titulo_id = await inserirTituloDa(e);
    const registrar: Escrita = async (x) => registrarGeracao(alvo, x, { data_referencia: INICIO, titulo_id });
    await expect(comoApp(sessaoDe(e), registrar)).rejects.toMatchObject(RLS);
  });
});

describe('recorrências: FKs compostas (nada mistura empresas)', () => {
  it.each([
    ['pessoa', 'recorrencias_pessoa_fk', (): Colunas => ({ pessoa_id: b.pessoaId })],
    ['conta', 'recorrencias_conta_prevista_fk', (): Colunas => ({ conta_prevista_id: b.contaId })],
  ])('%s de outra empresa é recusada no modelo', async (_caso, constraint, extra) => {
    const criando = comoApp(sessaoDe(a), async (x) => inserirModelo(a, x, extra()));
    await expect(criando).rejects.toMatchObject({ code: '23503', constraint });
  });

  it('categoria e recorrência de outra empresa são recusadas nas partes', async () => {
    const id = await criarRecorrencia(a);
    const comCategoria = comoApp(sessaoDe(a), async (x) =>
      inserirRateioDe({ e: a, id }, x, { categoria_id: b.categoriaId }),
    );
    const daCategoria = { code: '23503', constraint: 'recorrencia_rateios_categoria_fk' };
    await expect(comCategoria).rejects.toMatchObject(daCategoria);
    const naDeB = comoApp(sessaoDe(a), async (x) => inserirValorDe({ e: a, id: daB.id }, x));
    const daRecorrencia = { code: '23503', constraint: 'recorrencia_valores_recorrencia_fk' };
    await expect(naDeB).rejects.toMatchObject(daRecorrencia);
  });

  it('o título da geração é da mesma empresa', async () => {
    const id = await criarRecorrencia(a);
    const titulo_id = await inserirTituloDa(b);
    const gravando = comoApp(SISTEMA, async (x) =>
      registrarGeracao({ e: a, id }, x, { data_referencia: INICIO, titulo_id }),
    );
    const constraint = 'recorrencia_geracoes_titulo_fk';
    await expect(gravando).rejects.toMatchObject({ code: '23503', constraint });
  });
});

describe('recorrências: o que a aplicação não grava', () => {
  const comoDaB = async (sql: string): Promise<unknown> =>
    comoApp(sessaoDe(b), async (x) => x.query(sql, [daB.id]));

  it.each([
    `update recorrencias set bloqueada_em = now() where id = $1`,
    `update recorrencias set tipo_titulo = 'receber' where id = $1`,
    `update recorrencias set criado_por = id where id = $1`,
    `update recorrencia_rateios set percentual = 50 where recorrencia_id = $1`,
    `update recorrencia_valores set vigente_desde = '2027-01-01' where recorrencia_id = $1`,
    `update recorrencia_geracoes set data_referencia = '2027-01-01' where recorrencia_id = $1`,
    `delete from recorrencias where id = $1`,
    `delete from recorrencia_valores where recorrencia_id = $1`,
    `delete from recorrencia_geracoes where recorrencia_id = $1`,
  ])('sem GRANT: %s', async (sql) => {
    await expect(comoDaB(sql)).rejects.toMatchObject(SEM_GRANT);
  });

  it.each([
    `delete from recorrencias where id = $1`,
    `delete from recorrencia_valores where recorrencia_id = $1`,
    `delete from recorrencia_geracoes where recorrencia_id = $1`,
    `update recorrencia_geracoes set data_referencia = '2027-01-01' where recorrencia_id = $1`,
    `update recorrencia_rateios set percentual = 50 where recorrencia_id = $1`,
  ])('nem o dono: %s', async (sql) => {
    await expect(dono.query(sql, [daB.id])).rejects.toMatchObject(IMUTAVEL);
  });

  it.each(TABELAS)('%s não aceita TRUNCATE', async (tabela) => {
    await expect(dono.query(`truncate ${tabela} cascade`)).rejects.toMatchObject(IMUTAVEL);
  });

  it('o dono também não troca o tipo nem o criador', async () => {
    const origem = recusaCom('42501', 'a origem da recorrência não muda');
    for (const sql of [
      `update recorrencias set tipo_titulo = 'receber' where id = $1`,
      `update recorrencias set created_at = created_at - interval '1 day' where id = $1`,
      `update recorrencias set criado_por = '${a.usuarioId}' where id = $1`,
    ]) {
      await expect(dono.query(sql, [daB.id])).rejects.toMatchObject(origem);
    }
  });
});
