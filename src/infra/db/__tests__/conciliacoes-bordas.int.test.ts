// S7.2b · migration 09b conciliacoes, pelas bordas (QA): centavos no N:N (RN-20), SAVEPOINT e SET CONSTRAINTS,
// desfazer e refazer, tamanhos da justificativa (RN-17), conta inativa e as FKs quando o RLS não protege.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comoApp, comoDonoEmTransacao, dono, encerrarPools, type Executor } from './cenario-de-cadastros.js';
import { mudarConta, naSessao } from './cenario-de-extratos.js';
import {
  conciliando,
  conciliar,
  criarEmpresaDeConciliacoes,
  desfazendoConciliacao,
  type EmpresaDeConciliacoes,
  importarValores,
  inserirConciliacao,
  inserirItens,
  type Lados,
  linhaDe,
  movimentacaoDe,
  parConciliado,
  situacaoDe,
} from './cenario-de-conciliacoes.js';
import { recusaCom } from './cenario-do-livro.js';

const SOMA = recusaCom('23514', 'conciliacoes: a soma das linhas do extrato não é igual à das movimentações');
const FALTA = recusaCom('23514', 'ao menos uma linha do extrato e uma movimentação');
const FORA = recusaCom('42501', 'conciliacao_itens: o item entra só na transação que cria a conciliação');
const INATIVA = recusaCom('42501', 'conciliacoes: conta inativa não se concilia');

let e: EmpresaDeConciliacoes;
let b: EmpresaDeConciliacoes;
beforeAll(async () => {
  e = await criarEmpresaDeConciliacoes();
  b = await criarEmpresaDeConciliacoes();
});
afterAll(async () => {
  await encerrarPools();
});

async function ladosDe(doExtrato: readonly string[], doLivro: readonly string[]): Promise<Required<Lados>> {
  const { linhas } = await importarValores(e, doExtrato);
  const movimentacoes: string[] = [];
  for (const valor of doLivro) movimentacoes.push(await movimentacaoDe(e, valor));
  return { linhas, movimentacoes };
}

/** Quantas conciliações, ativas ou não, têm algum destes itens: zero prova que a recusa não deixou nada. */
async function conciliacoesCom({ linhas = [], movimentacoes = [] }: Lados): Promise<number> {
  const { rows } = await dono.query<{ n: number }>(
    `select count(distinct conciliacao_id)::int as n from conciliacao_itens
      where extrato_linha_id = any($1::uuid[]) or movimentacao_id = any($2::uuid[])`,
    [linhas, movimentacoes],
  );
  return rows[0]?.n ?? -1;
}

const TRES = ['-10.01', '-20.02', '-30.03'];
const MISTURADAS = ['-100.00', '250.10', '-0.05'];

describe('RN-20: N:N ao centavo, 3 linhas × 2 movimentações', () => {
  it.each<[string, string[], string[]]>([
    ['só saídas', TRES, ['-60.05', '-0.01']],
    ['sinais misturados', MISTURADAS, ['200.05', '-50.00']],
    ['soma zero dos dois lados, com valores diferentes', ['-5.00', '2.00', '3.00'], ['-7.00', '7.00']],
  ])('%s: fecha', async (_caso, doExtrato, doLivro) => {
    const id = await conciliar(e, await ladosDe(doExtrato, doLivro));
    expect(await situacaoDe(id)).toEqual({ status: 'ativa', itens: 5, ativos: 5 });
  });

  it.each<[string, string[], string[]]>([
    ['saídas, 1 centavo a mais no livro', TRES, ['-60.05', '-0.02']],
    ['saídas, 1 centavo a menos no livro', TRES, ['-60.04', '-0.01']],
    ['misturadas, 1 centavo a mais no livro', MISTURADAS, ['200.06', '-50.00']],
    ['misturadas, 1 centavo a menos no livro', MISTURADAS, ['200.04', '-50.00']],
    ['zero contra 1 centavo', ['-5.00', '2.00', '3.00'], ['-7.00', '7.01']],
    ['iguais só em valor absoluto', TRES, ['60.05', '0.01']],
  ])('%s: recusada, sem deixar nada', async (_caso, doExtrato, doLivro) => {
    const lados = await ladosDe(doExtrato, doLivro);
    await expect(conciliar(e, lados)).rejects.toMatchObject(SOMA);
    expect(await conciliacoesCom(lados)).toBe(0);
  });
});

/** Executa dentro de um SAVEPOINT e volta a ele: devolve o erro (ou null). */
async function tentarEVoltar(x: Executor, operacao: (x: Executor) => Promise<unknown>): Promise<unknown> {
  await x.query('savepoint tentativa');
  const erro = await operacao(x).then(
    () => null,
    (motivo: unknown) => motivo,
  );
  await x.query('rollback to savepoint tentativa');
  return erro;
}

const acrescentando =
  (conciliacaoId: string, lados: Lados) =>
  async (x: Executor): Promise<void> =>
    inserirItens(e, { conciliacaoId, ...lados }, x);

const conferirAgora = async (x: Executor): Promise<unknown> => x.query('set constraints all immediate');

describe('SAVEPOINT e SET CONSTRAINTS', () => {
  it('item desfeito por ROLLBACK TO não conta na soma', async () => {
    const lados = await ladosDe(['-10.00'], ['-10.00']);
    const extra = { linhas: [await linhaDe(e, '-0.01')] };
    const id = await naSessao(e, async (x) => {
      const nova = await conciliando(e, lados)(x);
      expect(await tentarEVoltar(x, acrescentando(nova, extra))).toBeNull();
      return nova;
    });
    expect(await situacaoDe(id)).toEqual({ status: 'ativa', itens: 2, ativos: 2 });
    expect(await conciliacoesCom(extra)).toBe(0);
  });

  it('item que entra num SAVEPOINT mantido conta na soma', async () => {
    const lados = await ladosDe(['-10.00'], ['-10.00']);
    const extra = { linhas: [await linhaDe(e, '-0.01')] };
    const gravando = naSessao(e, async (x) => {
      const nova = await conciliando(e, lados)(x);
      await x.query('savepoint extra');
      await inserirItens(e, { conciliacaoId: nova, ...extra }, x);
      await x.query('release savepoint extra');
    });
    await expect(gravando).rejects.toMatchObject(SOMA);
    expect(await conciliacoesCom(lados)).toBe(0);
  });

  it('engolir a recusa com um SAVEPOINT não a apaga: o COMMIT recusa de novo', async () => {
    const lados = await ladosDe(['-10.00'], ['-9.99']);
    let antecipada: unknown = null;
    const gravando = naSessao(e, async (x) => {
      await conciliando(e, lados)(x);
      antecipada = await tentarEVoltar(x, conferirAgora);
    });
    await expect(gravando).rejects.toMatchObject(SOMA);
    expect(antecipada).toMatchObject(SOMA);
    expect(await conciliacoesCom(lados)).toBe(0);
  });

  it('depois da recusa engolida, o item que faltava fecha a soma', async () => {
    const lados = await ladosDe(['-10.00'], ['-9.99']);
    const falta = { movimentacoes: [await movimentacaoDe(e, '-0.01')] };
    const id = await naSessao(e, async (x) => {
      const nova = await conciliando(e, lados)(x);
      expect(await tentarEVoltar(x, conferirAgora)).toMatchObject(SOMA);
      await inserirItens(e, { conciliacaoId: nova, ...falta }, x);
      return nova;
    });
    expect(await situacaoDe(id)).toEqual({ status: 'ativa', itens: 3, ativos: 3 });
  });

  it('com a conferência imediata, a conciliação vazia cai no próprio INSERT', async () => {
    let depois = false;
    const abrindo = naSessao(e, async (x) => {
      await conferirAgora(x);
      await inserirConciliacao(e, x);
      depois = true;
    });
    await expect(abrindo).rejects.toMatchObject(FALTA);
    expect(depois).toBe(false);
  });

  it('com a conferência imediata, o item a mais cai no próprio INSERT', async () => {
    const lados = await ladosDe(['-10.00'], ['-10.00']);
    const linhas = [await linhaDe(e, '-0.01')];
    let depois = false;
    const gravando = naSessao(e, async (x) => {
      const nova = await conciliando(e, lados)(x);
      await conferirAgora(x);
      await inserirItens(e, { conciliacaoId: nova, linhas }, x);
      depois = true;
    });
    await expect(gravando).rejects.toMatchObject(SOMA);
    expect(depois).toBe(false);
  });
});

describe('desfazer e refazer', () => {
  it('RN-19: com a conferência imediata, solta os itens antes de conferir', async () => {
    const { id } = await parConciliado(e);
    await naSessao(e, async (x) => {
      await conferirAgora(x);
      await desfazendoConciliacao(e, id)(x);
    });
    expect(await situacaoDe(id)).toEqual({ status: 'desfeita', itens: 2, ativos: 0 });
  });

  it('RN-19: na mesma transação, solta e concilia de novo as mesmas linhas', async () => {
    const { id, linhas, movimentacaoId } = await parConciliado(e);
    const nova = await naSessao(e, async (x) => {
      await desfazendoConciliacao(e, id)(x);
      return conciliando(e, { linhas, movimentacoes: [movimentacaoId] })(x);
    });
    expect(await situacaoDe(id)).toEqual({ status: 'desfeita', itens: 2, ativos: 0 });
    expect(await situacaoDe(nova)).toEqual({ status: 'ativa', itens: 2, ativos: 2 });
  });

  it('na mesma transação, a nova não aproveita a soma da desfeita', async () => {
    const { id, linhas } = await parConciliado(e);
    const movimentacoes = [await movimentacaoDe(e, '-12.89')];
    const trocando = naSessao(e, async (x) => {
      await desfazendoConciliacao(e, id)(x);
      await conciliando(e, { linhas, movimentacoes })(x);
    });
    await expect(trocando).rejects.toMatchObject(SOMA);
    expect(await situacaoDe(id)).toEqual({ status: 'ativa', itens: 2, ativos: 2 });
  });

  it('três voltas em transações separadas: uma ativa, e o histórico fica', async () => {
    const { id, linhas, movimentacaoId } = await parConciliado(e);
    const lados = { linhas, movimentacoes: [movimentacaoId] };
    const ids = [id];
    for (let volta = 0; volta < 3; volta++) {
      await naSessao(e, desfazendoConciliacao(e, ids.at(-1) ?? ''));
      ids.push(await conciliar(e, lados));
    }
    const status: (string | undefined)[] = [];
    for (const cada of ids) status.push((await situacaoDe(cada))?.status);
    expect(status).toEqual(['desfeita', 'desfeita', 'desfeita', 'ativa']);
    expect(await conciliacoesCom(lados)).toBe(4);
  });

  it('criada e desfeita na mesma transação: não recebe mais item', async () => {
    const lados = await ladosDe(['-5.00'], ['-5.00']);
    const mais = await ladosDe(['-1.00'], ['-1.00']);
    const criarEDesfazer = async (x: Executor): Promise<string> => {
      const nova = await conciliando(e, lados)(x);
      await desfazendoConciliacao(e, nova)(x);
      return nova;
    };
    const reabrindo = naSessao(e, async (x) => {
      await inserirItens(e, { conciliacaoId: await criarEDesfazer(x), ...mais }, x);
    });
    await expect(reabrindo).rejects.toMatchObject(FORA);
    expect(await situacaoDe(await naSessao(e, criarEDesfazer))).toEqual({
      status: 'desfeita',
      itens: 2,
      ativos: 0,
    });
  });

  it.each(['ativa', 'desfeita'])('item em conciliação %s de outra transação: recusado', async (status) => {
    const { id } = await parConciliado(e);
    if (status === 'desfeita') await naSessao(e, desfazendoConciliacao(e, id));
    const antes = await situacaoDe(id);
    const mais = await ladosDe(['-5.00'], ['-5.00']);
    const itens = { conciliacaoId: id, ...mais };
    await expect(naSessao(e, async (x) => inserirItens(e, itens, x))).rejects.toMatchObject(FORA);
    const peloDono = comoDonoEmTransacao(async (x) => inserirItens(e, itens, x));
    await expect(peloDono).rejects.toMatchObject(FORA);
    expect(await situacaoDe(id)).toEqual(antes);
  });
});

describe('RN-17: a justificativa de desfazer', () => {
  it.each<[string, string]>([
    ['vazia', ''],
    ['9 caracteres', 'x'.repeat(9)],
    ['9 caracteres entre tabulações e quebras de linha', `\t\n${'x'.repeat(9)}\r\n `],
    ['só espaços', ' '.repeat(20)],
    ['só tabulações e quebras de linha', '\t\n'.repeat(10)],
    ['501 caracteres', 'x'.repeat(501)],
  ])('%s: recusada, e continua ativa', async (_caso, texto) => {
    const { id } = await parConciliado(e);
    const constraint = 'conciliacoes_desfeita_ck';
    const desfazendo = naSessao(e, desfazendoConciliacao(e, id, texto));
    await expect(desfazendo).rejects.toMatchObject({ code: '23514', constraint });
    expect(await situacaoDe(id)).toEqual({ status: 'ativa', itens: 2, ativos: 2 });
  });

  it.each<[string, string]>([
    ['10 caracteres', 'x'.repeat(10)],
    ['10 com espaço no meio', 'linha nova'],
    ['10 com acento', 'ã'.repeat(10)],
    ['500 caracteres', 'ç'.repeat(500)],
  ])('%s: aceita e guardada como veio', async (_caso, texto) => {
    const { id } = await parConciliado(e);
    await naSessao(e, desfazendoConciliacao(e, id, texto));
    const { rows } = await dono.query(
      `select status, justificativa_desfazer from conciliacoes where id = $1`,
      [id],
    );
    expect(rows).toEqual([{ status: 'desfeita', justificativa_desfazer: texto }]);
  });
});

describe('conta inativa', () => {
  it('ninguém concilia nela: nem a empresa, nem o sistema, nem o dono', async () => {
    const propria = await criarEmpresaDeConciliacoes();
    const lados = {
      linhas: [await linhaDe(propria, '-3.00')],
      movimentacoes: [await movimentacaoDe(propria, '-3.00')],
    };
    await mudarConta(propria.contaId, { ativo: false }, dono);
    const conciliandoNela = async (x: Executor): Promise<void> => {
      await conciliando(propria, lados)(x);
    };
    await expect(naSessao(propria, conciliandoNela)).rejects.toMatchObject(INATIVA);
    await expect(comoApp({ sistema: true }, conciliandoNela)).rejects.toMatchObject(INATIVA);
    await expect(comoDonoEmTransacao(conciliandoNela)).rejects.toMatchObject(INATIVA);
    expect(await conciliacoesCom(lados)).toBe(0);
    await mudarConta(propria.contaId, { ativo: true }, dono);
    expect(await situacaoDe(await conciliar(propria, lados))).toMatchObject({ status: 'ativa' });
  });

  it('a outra conta inativa não atrapalha; desfazer e refazer na inativa para no refazer', async () => {
    const propria = await criarEmpresaDeConciliacoes();
    await mudarConta(propria.outraContaId, { ativo: false }, dono);
    const { id, linhas, movimentacaoId } = await parConciliado(propria);
    await mudarConta(propria.contaId, { ativo: false }, dono);
    const refazendo = naSessao(propria, async (x) => {
      await desfazendoConciliacao(propria, id)(x);
      await conciliando(propria, { linhas, movimentacoes: [movimentacaoId] })(x);
    });
    await expect(refazendo).rejects.toMatchObject(INATIVA);
    expect(await situacaoDe(id)).toEqual({ status: 'ativa', itens: 2, ativos: 2 });
  });
});

describe('as FKs separam empresa e conta mesmo sem o RLS (sistema e dono)', () => {
  const LINHA = 'conciliacao_itens_linha_fk';
  const MOVIMENTACAO = 'conciliacao_itens_movimentacao_fk';

  async function recusadoPelaFk(constraint: string, escrever: (x: Executor) => Promise<void>): Promise<void> {
    const recusa = { code: '23503', constraint };
    await expect(comoApp({ sistema: true }, escrever)).rejects.toMatchObject(recusa);
    await expect(comoDonoEmTransacao(escrever)).rejects.toMatchObject(recusa);
  }

  it.each<[string, string, () => Promise<Lados>]>([
    ['linha de outra empresa', LINHA, async () => ({ linhas: [await linhaDe(b, '-1.00')] })],
    ['linha de outra conta', LINHA, async () => ({ linhas: [await linhaDe(e, '-1.00', e.outraContaId)] })],
    ['linha que não existe', LINHA, async () => Promise.resolve({ linhas: [randomUUID()] })],
    [
      'movimentação de outra empresa',
      MOVIMENTACAO,
      async () => ({ movimentacoes: [await movimentacaoDe(b, '-1.00')] }),
    ],
    [
      'movimentação de outra conta',
      MOVIMENTACAO,
      async () => ({ movimentacoes: [await movimentacaoDe(e, '-1.00', e.outraContaId)] }),
    ],
    [
      'movimentação que não existe',
      MOVIMENTACAO,
      async () => Promise.resolve({ movimentacoes: [randomUUID()] }),
    ],
  ])('%s', async (_caso, constraint, lados) => {
    const itens = await lados();
    await recusadoPelaFk(constraint, async (x) => {
      await conciliando(e, itens)(x);
    });
  });

  it('conta de outra empresa, na conciliação', async () => {
    await recusadoPelaFk('conciliacoes_conta_fk', async (x) => {
      await inserirConciliacao(e, x, { conta_id: b.contaId });
    });
  });

  it('item de uma empresa ou conta em conciliação de outra', async () => {
    const daOutraConta = { movimentacoes: [await movimentacaoDe(e, '-1.00', e.outraContaId)] };
    const daOutraEmpresa = { linhas: [await linhaDe(b, '-1.00')] };
    await recusadoPelaFk('conciliacao_itens_conciliacao_fk', async (x) => {
      const conciliacaoId = await inserirConciliacao(e, x);
      await inserirItens(e, { conciliacaoId, contaId: e.outraContaId, ...daOutraConta }, x);
    });
    await recusadoPelaFk('conciliacao_itens_conciliacao_fk', async (x) => {
      const conciliacaoId = await inserirConciliacao(e, x);
      await inserirItens(b, { conciliacaoId, ...daOutraEmpresa }, x);
    });
  });

  it('usuário que não existe não cria nem desfaz', async () => {
    const ninguem = { ...e, usuarioId: randomUUID() };
    const { id } = await parConciliado(e);
    await recusadoPelaFk('conciliacoes_criada_por_fk', async (x) => {
      await inserirConciliacao(ninguem, x);
    });
    const desfazendo = comoApp({ sistema: true }, desfazendoConciliacao(ninguem, id));
    const constraint = 'conciliacoes_desfeita_por_fk';
    await expect(desfazendo).rejects.toMatchObject({ code: '23503', constraint });
    expect(await situacaoDe(id)).toMatchObject({ status: 'ativa', ativos: 2 });
  });
});
