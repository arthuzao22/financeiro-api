// S7.2a · migration 09 extratos: RLS entre empresas, GRANT por coluna, FKs compostas e imutabilidade nas
// quatro tabelas (mapeamentos_csv, importacoes_extrato, importacao_linhas e extrato_linhas).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comoApp, type ContextoApp, dono, encerrarPools } from './cenario-de-cadastros.js';
import {
  abrir,
  type Colunas,
  confirmando,
  criarEmpresaDeExtratos,
  desfazendo,
  type EmpresaDeExtratos,
  importar,
  inserirPrevia,
  levar,
  mudar,
  naSessao,
  prepararImportacao,
  sessaoDe,
  statusDe,
} from './cenario-de-extratos.js';
import { recusaCom } from './cenario-do-livro.js';

const TABELAS = ['mapeamentos_csv', 'importacoes_extrato', 'importacao_linhas', 'extrato_linhas'];
const RLS = recusaCom('42501', 'row-level security');
const SEM_GRANT = recusaCom('42501', 'permission denied');
const IMUTAVEL = recusaCom('42501', 'imutável');

let a: EmpresaDeExtratos;
let b: EmpresaDeExtratos;
let daB: string;

const mapear = async (empresa: EmpresaDeExtratos, quem: ContextoApp): Promise<unknown> =>
  comoApp(quem, async (x) =>
    x.query(
      `insert into mapeamentos_csv (id, organizacao_id, nome, config)
       values (gen_random_uuid(), $1, gen_random_uuid()::text, '{}')`,
      [empresa.organizacaoId],
    ),
  );

beforeAll(async () => {
  a = await criarEmpresaDeExtratos();
  b = await criarEmpresaDeExtratos();
  daB = await importar(b);
  await mapear(b, sessaoDe(b));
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

describe('extratos: RLS', () => {
  it.each(TABELAS)('%s: só a empresa, a plataforma e o sistema leem', async (tabela) => {
    expect(await contarDaB(sessaoDe(a), tabela)).toBe(0);
    expect(await contarDaB({}, tabela)).toBe(0);
    expect(await contarDaB(sessaoDe(b), tabela)).toBe(1);
    expect(await contarDaB({ admin: true }, tabela)).toBe(1);
    expect(await contarDaB({ sistema: true }, tabela)).toBe(1);
  });

  it('outra empresa, sem empresa, plataforma e somente leitura não gravam', async () => {
    const recusados: ContextoApp[] = [
      sessaoDe(a),
      { usuarioId: b.usuarioId },
      { admin: true, usuarioId: b.usuarioId },
      { ...sessaoDe(b), somenteLeitura: true },
    ];
    for (const quem of recusados) {
      await expect(comoApp(quem, async (x) => abrir(b, x))).rejects.toMatchObject(RLS);
      await expect(mapear(b, quem)).rejects.toMatchObject(RLS);
    }
  });

  it('linhas da prévia e do extrato também não entram na empresa alheia nem em somente leitura', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await prepararImportacao(e);
    const naPrevia = comoApp(sessaoDe(a), async (x) => inserirPrevia({ ...e, id }, [{}], x));
    await expect(naPrevia).rejects.toMatchObject(RLS);
    const alheia = comoApp(sessaoDe(a), async (x) =>
      x.query(
        `insert into extrato_linhas (id, organizacao_id, conta_id, importacao_id, posicao, data, valor,
                                     descricao, impressao_digital, ocorrencia)
         values (gen_random_uuid(), $1, $2, $3, 1, '2026-12-10', -1, '', 'x', 1)`,
        [e.organizacaoId, e.contaId, id],
      ),
    );
    await expect(alheia).rejects.toMatchObject(RLS);
    const lendo = comoApp({ ...sessaoDe(e), somenteLeitura: true }, confirmando(e, id));
    await expect(lendo).rejects.toMatchObject(RLS);
  });

  it('outra empresa não altera a importação: nenhuma linha é alcançada', async () => {
    expect(await naSessao(a, desfazendo(a, daB))).toBe(0);
    expect(await statusDe(daB)).toBe('confirmada');
  });

  it('quem abre é o usuário da sessão; outro, só pelo sistema', async () => {
    const e = await criarEmpresaDeExtratos();
    const deOutro = { criada_por: a.usuarioId };
    await expect(naSessao(e, async (x) => abrir(e, x, deOutro))).rejects.toMatchObject(RLS);
    await expect(comoApp({ sistema: true }, async (x) => abrir(e, x, deOutro))).resolves.not.toBe('');
  });
});

describe('extratos: FKs compostas (nada mistura empresas)', () => {
  it.each([
    ['conta', 'importacoes_extrato_conta_fk', (): Colunas => ({ conta_id: b.contaId })],
    ['arquivo', 'importacoes_extrato_arquivo_fk', (): Colunas => ({ arquivo_id: b.arquivoId })],
  ])('%s de outra empresa é recusado na importação', async (_caso, constraint, extra) => {
    const abrindo = naSessao(a, async (x) => abrir(a, x, extra()));
    await expect(abrindo).rejects.toMatchObject({ code: '23503', constraint });
  });

  it('importação de outra empresa não recebe linha', async () => {
    const gravando = naSessao(a, async (x) => inserirPrevia({ ...a, id: daB }, [{}], x));
    const constraint = 'importacao_linhas_importacao_fk';
    await expect(gravando).rejects.toMatchObject({ code: '23503', constraint });
  });

  it('a linha do extrato é da conta da importação', async () => {
    const id = await prepararImportacao(a);
    const trocas = { conta_id: `'${a.outraContaId}'::uuid` };
    const levando = naSessao(a, async (x) => {
      await mudar(id, { status: 'confirmada', confirmada_por: a.usuarioId }, x);
      await levar(id, x, { trocas });
    });
    await expect(levando).rejects.toMatchObject({
      code: '23503',
      constraint: 'extrato_linhas_importacao_fk',
    });
  });
});

describe('extratos: GRANT e imutabilidade', () => {
  it.each(TABELAS)('%s: DELETE e TRUNCATE negados à aplicação, inclusive ao sistema', async (tabela) => {
    for (const comando of [`delete from ${tabela}`, `truncate ${tabela} cascade`]) {
      for (const quem of [sessaoDe(b), { sistema: true }]) {
        await expect(comoApp(quem, async (x) => x.query(comando))).rejects.toMatchObject(SEM_GRANT);
      }
    }
    await expect(dono.query(`truncate ${tabela} cascade`)).rejects.toMatchObject(IMUTAVEL);
  });

  it.each([
    'update importacao_linhas set valor = 1',
    'update extrato_linhas set anulada_em = now()',
    'update importacoes_extrato set conta_id = conta_id',
    'update importacoes_extrato set expira_em = now()',
    'update importacoes_extrato set confirmada_em = now()',
    'update mapeamentos_csv set conta_id = null',
  ])('a aplicação não tem GRANT para: %s', async (comando) => {
    await expect(naSessao(b, async (x) => x.query(comando))).rejects.toMatchObject(SEM_GRANT);
  });

  it.each(['expira_em', 'created_at', 'confirmada_em', 'desfeita_em'])(
    'a data %s é do banco: a aplicação não a envia ao abrir',
    async (coluna) => {
      const abrindo = naSessao(a, async (x) => abrir(a, x, { [coluna]: '2030-01-01' }));
      await expect(abrindo).rejects.toMatchObject(SEM_GRANT);
    },
  );

  it.each(['importacoes_extrato', 'importacao_linhas', 'extrato_linhas'])(
    '%s: nem o dono apaga',
    async (tabela) => {
      const apagando = dono.query(`delete from ${tabela} where organizacao_id = $1`, [b.organizacaoId]);
      await expect(apagando).rejects.toMatchObject(IMUTAVEL);
    },
  );

  it('nem o dono muda a prévia, a linha do extrato ou a anula sem desfazer', async () => {
    const casos: [string, object][] = [
      ['update importacao_linhas set valor = 1', IMUTAVEL],
      ['update extrato_linhas set valor = 1', recusaCom('42501', 'não muda')],
      ['update extrato_linhas set valor = 1, anulada_em = now()', recusaCom('42501', 'não muda')],
      ['update extrato_linhas set anulada_em = now()', recusaCom('42501', 'só se anula ao desfazer')],
    ];
    for (const [comando, recusa] of casos) {
      const mudando = dono.query(`${comando} where organizacao_id = $1`, [b.organizacaoId]);
      await expect(mudando).rejects.toMatchObject(recusa);
    }
  });

  it('as funções dos gatilhos não são executáveis por ninguém além do dono', async () => {
    const { rows } = await dono.query(
      `select proname from pg_proc
        where proname in ('importacoes_extrato_abrir', 'importacoes_extrato_transicao',
                          'importacoes_extrato_desfazer', 'importacao_linhas_conferir',
                          'extrato_linhas_conferir', 'extrato_linhas_proteger', 'extrato_linhas_anuladas')
          and prosecdef and not has_function_privilege('zflow_app', oid, 'execute')`,
    );
    expect(rows).toHaveLength(7);
  });
});
