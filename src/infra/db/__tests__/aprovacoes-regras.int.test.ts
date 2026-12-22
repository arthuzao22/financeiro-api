// S5.2 · migrations 07 aprovacoes e 07b aprovacoes_protecoes (docs/04 P12; D60 a, D61 a; RN-08): a
// regra de aprovação (faixa, listas da própria empresa) e os níveis 1..n, conferidos no COMMIT.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { na, type Pessoas, pessoasDaAprovacao, RECUSA, SEM_GRANT } from './cena-de-aprovacao.js';
import {
  inserirRegra,
  type NivelDoRetrato,
  type NovaRegra,
  porPapel,
  porPessoas,
} from './cenario-de-aprovacoes.js';
import {
  comoDonoEmTransacao,
  criarUsuario,
  dono,
  encerrarPools,
  type Executor,
  inserirAnalitica,
  inserirCentro,
} from './cenario-de-cadastros.js';

afterAll(async () => {
  await encerrarPools();
});

const CK = (constraint: string): object => ({ code: '23514', constraint });

async function gravar(p: Pessoas, dados: Partial<NovaRegra>): Promise<void> {
  const niveis = [porPapel(1, 1, 'aprovador')];
  await na(p, p.usuarioId, async (c) =>
    inserirRegra({ organizacaoId: p.organizacaoId, niveis, ...dados }, c),
  );
}

async function inserirNivel(p: Pessoas, n: NivelDoRetrato, executor: Executor): Promise<void> {
  await executor.query(
    `insert into regra_niveis (id, organizacao_id, regra_id, ordem, aprovacoes_minimas,
                               aprovadores_usuario_ids, aprovadores_papel)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [randomUUID(), p.organizacaoId, p.regra.id, n.ordem, n.aprovacoesMinimas, n.usuarioIds, n.papel],
  );
}

/** Apaga os níveis das ordens dadas. */
async function apagarNiveis(p: Pessoas, ordens: readonly number[], executor: Executor): Promise<void> {
  await executor.query(`delete from regra_niveis where regra_id = $1 and ordem = any($2::int[])`, [
    p.regra.id,
    ordens,
  ]);
}

async function ordensDa(p: Pessoas): Promise<number[]> {
  const { rows } = await dono.query<{ ordem: number }>(
    `select ordem from regra_niveis where regra_id = $1 order by ordem`,
    [p.regra.id],
  );
  return rows.map((linha) => linha.ordem);
}

describe('regra: faixa e listas (D60 a, D61 a)', () => {
  it.each<[string, Partial<NovaRegra>, string]>([
    ['nome em branco', { nome: ' ' }, 'regras_aprovacao_nome_ck'],
    ['D61 a: título a receber', { tipoTitulo: 'receber' }, 'regras_aprovacao_tipo_titulo_ck'],
    ['mínimo negativo', { valorMinimo: '-0.01' }, 'regras_aprovacao_valor_minimo_ck'],
    ['máximo zero', { valorMinimo: null, valorMaximo: '0.00' }, 'regras_aprovacao_valor_maximo_ck'],
    [
      'faixa invertida por 1 centavo',
      { valorMinimo: '100.01', valorMaximo: '100.00' },
      'regras_aprovacao_faixa_ck',
    ],
  ])('%s → CHECK', async (_caso, dados, constraint) => {
    await expect(gravar(await pessoasDaAprovacao(), dados)).rejects.toMatchObject(CK(constraint));
  });

  it.each<[string, Partial<NovaRegra>]>([
    ['faixa de um valor só', { valorMinimo: '5000.00', valorMaximo: '5000.00' }],
    ['sem faixa', { valorMinimo: null, valorMaximo: null }],
    ['mínimo zero', { valorMinimo: '0.00' }],
  ])('%s → aceita', async (_caso, dados) => {
    await expect(gravar(await pessoasDaAprovacao(), dados)).resolves.toBeUndefined();
  });

  it('categoria: a da empresa passa; de outra empresa ou inexistente → 23503, mesma mensagem', async () => {
    const p = await pessoasDaAprovacao();
    const { organizacaoId } = await pessoasDaAprovacao();
    await expect(gravar(p, { categoriaIds: [p.categoriaId] })).resolves.toBeUndefined();
    for (const id of [await inserirAnalitica({ organizacaoId }), randomUUID()]) {
      await expect(gravar(p, { categoriaIds: [p.categoriaId, id] })).rejects.toMatchObject(RECUSA.categoria);
    }
  });

  it('centro: o da empresa passa; de outra empresa ou inexistente → 23503, na criação e na edição', async () => {
    const p = await pessoasDaAprovacao();
    const { organizacaoId } = await pessoasDaAprovacao();
    const centro = await inserirCentro({ organizacaoId: p.organizacaoId });
    await expect(gravar(p, { centroCustoIds: [centro] })).resolves.toBeUndefined();
    for (const id of [await inserirCentro({ organizacaoId }), randomUUID()]) {
      await expect(gravar(p, { centroCustoIds: [centro, id] })).rejects.toMatchObject(RECUSA.centro);
      const editando = na(p, p.usuarioId, async (c) =>
        c.query(`update regras_aprovacao set centro_custo_ids = $2 where id = $1`, [p.regra.id, [id]]),
      );
      await expect(editando).rejects.toMatchObject(RECUSA.centro);
    }
  });
});

describe('níveis 1..n no COMMIT (D60 a)', () => {
  it.each<[string, number[]]>([
    ['sem níveis', []],
    ['só o nível 2', [2]],
    ['níveis 1 e 3 na mesma transação', [1, 3]],
  ])('regra: %s → 23514 (app e dono)', async (_caso, ordens) => {
    const p = await pessoasDaAprovacao();
    const niveis = ordens.map((ordem) => porPapel(ordem, 1, 'aprovador'));
    await expect(gravar(p, { niveis })).rejects.toMatchObject(RECUSA.semNiveis);
    const { organizacaoId } = p;
    await expect(inserirRegra({ organizacaoId, niveis })).rejects.toMatchObject(RECUSA.semNiveis);
  });

  it('apagar o 1º nível ou todos sem repor → recusado; apagar o último → passa', async () => {
    const p = await pessoasDaAprovacao();
    for (const ordens of [[1], [1, 2]]) {
      const apagar = async (c: Executor): Promise<void> => apagarNiveis(p, ordens, c);
      await expect(na(p, p.usuarioId, apagar)).rejects.toMatchObject(RECUSA.semNiveis);
      await expect(comoDonoEmTransacao(apagar)).rejects.toMatchObject(RECUSA.semNiveis);
    }
    expect(await ordensDa(p)).toEqual([1, 2]);
    await na(p, p.usuarioId, async (c) => apagarNiveis(p, [2], c));
    expect(await ordensDa(p)).toEqual([1]);
  });

  it('trocar os níveis inteiros na mesma transação → passa', async () => {
    const p = await pessoasDaAprovacao();
    await na(p, p.usuarioId, async (c) => {
      await apagarNiveis(p, [1, 2], c);
      await inserirNivel(p, porPessoas(1, 1, [p.davi]), c);
      await inserirNivel(p, porPapel(2, 1, 'financeiro'), c);
      await inserirNivel(p, porPapel(3, 2, 'aprovador'), c);
    });
    expect(await ordensDa(p)).toEqual([1, 2, 3]);
  });

  it('nível não muda no lugar (sem UPDATE) e a regra não se apaga', async () => {
    const p = await pessoasDaAprovacao();
    for (const sql of [
      'update regra_niveis set aprovacoes_minimas = 1 where regra_id = $1',
      'delete from regras_aprovacao where id = $1',
    ]) {
      await expect(na(p, p.usuarioId, async (c) => c.query(sql, [p.regra.id]))).rejects.toThrow(SEM_GRANT);
    }
  });
});

describe('aprovadores do nível (RN-08, D60 a)', () => {
  it.each<[string, (p: Pessoas) => Partial<NivelDoRetrato>, string]>([
    ['ninguém', () => ({ papel: null }), 'regra_niveis_aprovadores_ck'],
    ['pessoas e papel juntos', (p) => ({ usuarioIds: [p.ana] }), 'regra_niveis_aprovadores_ck'],
    ['mínimo zero', () => ({ aprovacoesMinimas: 0 }), 'regra_niveis_minimo_ck'],
    [
      'mínimo maior que as pessoas',
      (p) => ({ usuarioIds: [p.ana], papel: null, aprovacoesMinimas: 2 }),
      'regra_niveis_minimo_pessoas_ck',
    ],
    ['papel inexistente', () => ({ papel: 'dono' }), 'regra_niveis_papel_ck'],
    ['ordem zero', () => ({ ordem: 0 }), 'regra_niveis_ordem_ck'],
  ])('%s → CHECK', async (_caso, troca, constraint) => {
    const p = await pessoasDaAprovacao();
    const n = { ...porPapel(3, 1, 'aprovador'), ...troca(p) };
    await expect(na(p, p.usuarioId, async (c) => inserirNivel(p, n, c))).rejects.toMatchObject(
      CK(constraint),
    );
  });

  it('pessoa repetida → 23514; de outra empresa ou inexistente → 23503, mesma mensagem', async () => {
    const p = await pessoasDaAprovacao();
    const outra = await pessoasDaAprovacao();
    const com = async (ids: string[]): Promise<void> =>
      na(p, p.usuarioId, async (c) => inserirNivel(p, porPessoas(3, 1, ids), c));
    await expect(com([p.ana, p.ana])).rejects.toMatchObject(RECUSA.pessoaRepetida);
    for (const id of [outra.ana, await criarUsuario(), randomUUID()]) {
      await expect(com([p.ana, id])).rejects.toMatchObject(RECUSA.semVinculo);
    }
    await expect(com([p.ana, p.bia])).resolves.toBeUndefined();
  });
});
