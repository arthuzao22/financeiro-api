// S7.2b · migration 09b conciliacoes: RLS entre empresas, GRANT por coluna, FKs por empresa e conta e
// imutabilidade em conciliacoes e conciliacao_itens.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  comoApp,
  comoDonoEmTransacao,
  type ContextoApp,
  dono,
  encerrarPools,
} from './cenario-de-cadastros.js';
import { naSessao, sessaoDe } from './cenario-de-extratos.js';
import {
  conciliar,
  criarEmpresaDeConciliacoes,
  desfazendoConciliacao,
  type EmpresaDeConciliacoes,
  inserirConciliacao,
  inserirItens,
  type Lados,
  linhaDe,
  movimentacaoDe,
  type ParConciliado,
  parConciliado,
  situacaoDe,
} from './cenario-de-conciliacoes.js';
import { recusaCom } from './cenario-do-livro.js';

const TABELAS = ['conciliacoes', 'conciliacao_itens'];
const RLS = recusaCom('42501', 'row-level security');
const SEM_GRANT = recusaCom('42501', 'permission denied');
const IMUTAVEL = recusaCom('42501', 'imutável');
const VALOR = '-12.90';

let a: EmpresaDeConciliacoes;
let b: EmpresaDeConciliacoes;
let daB: ParConciliado;

beforeAll(async () => {
  a = await criarEmpresaDeConciliacoes();
  b = await criarEmpresaDeConciliacoes();
  daB = await parConciliado(b);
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

describe('conciliações: RLS', () => {
  it.each([
    ['conciliacoes', 1],
    ['conciliacao_itens', 2],
  ])('%s: só a empresa, a plataforma e o sistema leem', async (tabela, quantas) => {
    expect(await contarDaB(sessaoDe(a), tabela)).toBe(0);
    expect(await contarDaB({}, tabela)).toBe(0);
    expect(await contarDaB(sessaoDe(b), tabela)).toBe(quantas);
    expect(await contarDaB({ admin: true }, tabela)).toBe(quantas);
    expect(await contarDaB({ sistema: true }, tabela)).toBe(quantas);
  });

  it('outra empresa, sem empresa, plataforma e somente leitura não gravam', async () => {
    const recusados: ContextoApp[] = [
      sessaoDe(a),
      { usuarioId: b.usuarioId },
      { admin: true, usuarioId: b.usuarioId },
      { ...sessaoDe(b), somenteLeitura: true },
    ];
    for (const quem of recusados) {
      await expect(comoApp(quem, async (x) => inserirConciliacao(b, x))).rejects.toMatchObject(RLS);
      const comItem = comoApp(quem, async (x) =>
        inserirItens(b, { conciliacaoId: daB.id, linhas: daB.linhas }, x),
      );
      await expect(comItem).rejects.toMatchObject(RLS);
    }
  });

  it('quem concilia é o usuário da sessão', async () => {
    const deOutro = { criada_por: a.usuarioId };
    await expect(naSessao(b, async (x) => inserirConciliacao(b, x, deOutro))).rejects.toMatchObject(RLS);
  });

  it('outra empresa não desfaz: nenhuma linha é alcançada; somente leitura é recusada', async () => {
    expect(await naSessao(a, desfazendoConciliacao(a, daB.id))).toBe(0);
    const lendo = comoApp({ ...sessaoDe(b), somenteLeitura: true }, desfazendoConciliacao(b, daB.id));
    await expect(lendo).rejects.toMatchObject(RLS);
    expect(await situacaoDe(daB.id)).toMatchObject({ status: 'ativa', ativos: 2 });
  });
});

describe('conciliações: nada mistura empresas nem contas', () => {
  it('conta de outra empresa é recusada', async () => {
    const abrindo = naSessao(a, async (x) => inserirConciliacao(a, x, { conta_id: b.contaId }));
    await expect(abrindo).rejects.toMatchObject({ code: '23503', constraint: 'conciliacoes_conta_fk' });
  });

  it('conciliação de outra empresa não recebe item', async () => {
    const linhas = [await linhaDe(a, VALOR)];
    const gravando = naSessao(a, async (x) => inserirItens(a, { conciliacaoId: daB.id, linhas }, x));
    const constraint = 'conciliacao_itens_conciliacao_fk';
    await expect(gravando).rejects.toMatchObject({ code: '23503', constraint });
  });

  const LINHA = 'conciliacao_itens_linha_fk';
  const MOVIMENTACAO = 'conciliacao_itens_movimentacao_fk';
  it.each<[string, string, () => Promise<Lados>]>([
    ['linha de outra empresa', LINHA, async () => ({ linhas: [await linhaDe(b, VALOR)] })],
    ['linha de outra conta', LINHA, async () => ({ linhas: [await linhaDe(a, VALOR, a.outraContaId)] })],
    [
      'movimentação de outra empresa',
      MOVIMENTACAO,
      async () => ({ movimentacoes: [await movimentacaoDe(b, VALOR)] }),
    ],
    [
      'movimentação de outra conta',
      MOVIMENTACAO,
      async () => ({ movimentacoes: [await movimentacaoDe(a, VALOR, a.outraContaId)] }),
    ],
  ])('%s é recusada', async (_caso, constraint, lados) => {
    await expect(conciliar(a, await lados())).rejects.toMatchObject({ code: '23503', constraint });
  });

  it('o item não declara conta diferente da conciliação', async () => {
    const linhas = [await linhaDe(a, VALOR, a.outraContaId)];
    const gravando = naSessao(a, async (x) => {
      const conciliacaoId = await inserirConciliacao(a, x);
      await inserirItens(a, { conciliacaoId, linhas, contaId: a.outraContaId }, x);
    });
    const constraint = 'conciliacao_itens_conciliacao_fk';
    await expect(gravando).rejects.toMatchObject({ code: '23503', constraint });
  });
});

describe('conciliações: GRANT e imutabilidade', () => {
  it.each(TABELAS)('%s: DELETE e TRUNCATE negados à aplicação e recusados ao dono', async (tabela) => {
    for (const comando of [`delete from ${tabela}`, `truncate ${tabela} cascade`]) {
      for (const quem of [sessaoDe(b), { sistema: true }]) {
        await expect(comoApp(quem, async (x) => x.query(comando))).rejects.toMatchObject(SEM_GRANT);
      }
      await expect(dono.query(comando)).rejects.toMatchObject(IMUTAVEL);
    }
  });

  it.each([
    'update conciliacao_itens set ativo = false',
    'update conciliacoes set conta_id = conta_id',
    'update conciliacoes set criada_por = criada_por',
    'update conciliacoes set desfeita_em = now()',
    'update conciliacoes set created_at = now()',
  ])('a aplicação não tem GRANT para: %s', async (comando) => {
    await expect(naSessao(b, async (x) => x.query(comando))).rejects.toMatchObject(SEM_GRANT);
  });

  it('created_at é do banco: a aplicação não o envia', async () => {
    const abrindo = naSessao(a, async (x) =>
      x.query(
        `insert into conciliacoes (id, organizacao_id, conta_id, criada_por, created_at)
         values ($1, $2, $3, $4, now())`,
        [randomUUID(), a.organizacaoId, a.contaId, a.usuarioId],
      ),
    );
    await expect(abrindo).rejects.toMatchObject(SEM_GRANT);
  });

  it('nem o dono muda a origem, troca o item ou o solta sem desfazer', async () => {
    const casos: [string, object][] = [
      [
        `update conciliacoes set conta_id = '${b.outraContaId}'`,
        recusaCom('42501', 'a origem da conciliação'),
      ],
      ['update conciliacoes set versao = 9', recusaCom('42501', 'só muda ao ser desfeita')],
      [
        'update conciliacao_itens set conta_id = gen_random_uuid()',
        recusaCom('42501', 'item da conciliação não'),
      ],
      ['update conciliacao_itens set ativo = false', recusaCom('42501', 'só se solta ao desfazer')],
    ];
    for (const [comando, recusa] of casos) {
      const mudando = dono.query(`${comando} where organizacao_id = $1`, [b.organizacaoId]);
      await expect(mudando).rejects.toMatchObject(recusa);
    }
  });

  it('as conferências valem também para o dono', async () => {
    const vazia = comoDonoEmTransacao(async (x) => {
      await inserirConciliacao(b, x);
    });
    await expect(vazia).rejects.toMatchObject(recusaCom('23514', 'ao menos uma linha'));
  });

  it('as funções dos gatilhos não são executáveis pela aplicação', async () => {
    const { rows } = await dono.query(
      `select proname from pg_proc
        where (proname like 'conciliaco%' or proname like 'conciliacao\\_itens%'
               or proname in ('movimentacoes_nao_conciliada', 'extrato_linhas_anuladas'))
          and not has_function_privilege('zflow_app', oid, 'execute')`,
    );
    expect(rows).toHaveLength(10);
  });
});
