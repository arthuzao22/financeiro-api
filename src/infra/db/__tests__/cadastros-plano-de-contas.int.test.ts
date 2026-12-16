// S3.1 · migration 04 cadastros (docs/04 P10, D43): linhas da DRE, categorias e centros de custo
// no Postgres real. CHECKs de domínio (linha da DRE obrigatória na analítica não patrimonial, tipo
// e sinal da linha), gatilhos de hierarquia (sem ciclo, pai sintético, mesma natureza, pai ativo,
// sem filha ativa, linha do tipo soma), ordem única adiada e corridas entre duas transações.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import {
  comoApp,
  comoDonoEmTransacao,
  criarEmpresa,
  dono,
  emCorrida,
  encerrarPools,
  inserirAnalitica,
  inserirCategoria,
  inserirCentro,
  inserirLinha,
} from './cenario-de-cadastros.js';

afterAll(async () => {
  await encerrarPools();
});

const NATUREZAS_DA_DRE = ['receita', 'deducao', 'custo', 'despesa', 'financeira', 'imposto_lucro'];
const recusa = (constraint: string): object => ({ code: '23514', constraint });

describe('cadastros: categoria e linha da DRE (CHECK categorias_linha_dre_ck)', () => {
  it.each(NATUREZAS_DA_DRE)(
    'Núcleo: categoria analítica sem linha da DRE é recusada (natureza %s)',
    async (natureza) => {
      const organizacaoId = await criarEmpresa();
      await expect(inserirCategoria({ organizacaoId, natureza, analitica: true })).rejects.toMatchObject(
        recusa('categorias_linha_dre_ck'),
      );
    },
  );

  it('Núcleo: categoria analítica patrimonial sem linha da DRE é aceita; com linha, recusada', async () => {
    const organizacaoId = await criarEmpresa();
    await expect(
      inserirCategoria({ organizacaoId, natureza: 'patrimonial', analitica: true }),
    ).resolves.toBeTypeOf('string');
    const linhaDreId = await inserirLinha({ organizacaoId });
    await expect(
      inserirCategoria({ organizacaoId, natureza: 'patrimonial', analitica: true, linhaDreId }),
    ).rejects.toMatchObject(recusa('categorias_linha_dre_ck'));
  });

  it('sintética sem linha da DRE é aceita; com linha, recusada', async () => {
    const organizacaoId = await criarEmpresa();
    await expect(inserirCategoria({ organizacaoId, natureza: 'receita' })).resolves.toBeTypeOf('string');
    const linhaDreId = await inserirLinha({ organizacaoId });
    await expect(inserirCategoria({ organizacaoId, natureza: 'receita', linhaDreId })).rejects.toMatchObject(
      recusa('categorias_linha_dre_ck'),
    );
  });

  it('analítica de cada natureza da DRE com linha soma é aceita', async () => {
    const organizacaoId = await criarEmpresa();
    for (const natureza of NATUREZAS_DA_DRE) {
      await expect(inserirAnalitica({ organizacaoId, natureza })).resolves.toBeTypeOf('string');
    }
  });

  it('natureza fora do domínio é recusada', async () => {
    const organizacaoId = await criarEmpresa();
    await expect(inserirCategoria({ organizacaoId, natureza: 'investimento' })).rejects.toMatchObject(
      recusa('categorias_natureza_ck'),
    );
  });

  it('categoria apontando para linha subtotal é recusada (categorias_linha_dre_soma)', async () => {
    const organizacaoId = await criarEmpresa();
    const subtotal = await inserirLinha({ organizacaoId, tipo: 'subtotal' });
    await expect(
      inserirCategoria({ organizacaoId, natureza: 'receita', analitica: true, linhaDreId: subtotal }),
    ).rejects.toMatchObject(recusa('categorias_linha_dre_soma'));
  });

  it('código repetido na mesma empresa é recusado (23505), inclusive com a outra inativa', async () => {
    const organizacaoId = await criarEmpresa();
    await inserirCategoria({ organizacaoId, codigo: '1.1', ativo: false });
    await expect(inserirCategoria({ organizacaoId, codigo: '1.1' })).rejects.toMatchObject({
      code: '23505',
      constraint: 'categorias_codigo_uk',
    });
    await expect(
      inserirCategoria({ organizacaoId: await criarEmpresa(), codigo: '1.1' }),
    ).resolves.toBeTypeOf('string');
  });
});

describe('cadastros: linhas_dre (tipo, sinal, ordem, código)', () => {
  it('soma sem sinal e subtotal com sinal são recusados; tipo inválido também', async () => {
    const organizacaoId = await criarEmpresa();
    await expect(inserirLinha({ organizacaoId, tipo: 'soma', sinal: null })).rejects.toMatchObject(
      recusa('linhas_dre_sinal_ck'),
    );
    await expect(inserirLinha({ organizacaoId, tipo: 'subtotal', sinal: 'positivo' })).rejects.toMatchObject(
      recusa('linhas_dre_sinal_ck'),
    );
    await expect(inserirLinha({ organizacaoId, tipo: 'soma', sinal: 'neutro' })).rejects.toMatchObject(
      recusa('linhas_dre_sinal_ck'),
    );
    await expect(inserirLinha({ organizacaoId, tipo: 'total', sinal: null })).rejects.toMatchObject(
      recusa('linhas_dre_tipo_ck'),
    );
    for (const sinal of ['positivo', 'negativo', 'misto']) {
      await expect(inserirLinha({ organizacaoId, sinal })).resolves.toBeTypeOf('string');
    }
  });

  it('a aplicação não muda o tipo da linha (GRANT por coluna, 42501), mas muda o nome', async () => {
    const organizacaoId = await criarEmpresa();
    const linha = await inserirLinha({ organizacaoId });
    await expect(
      comoApp({ organizacaoId }, async (c) =>
        c.query(`update linhas_dre set tipo = 'subtotal', sinal = null where id = $1`, [linha]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    const alterada = await comoApp({ organizacaoId }, async (c) =>
      c.query(`update linhas_dre set nome = 'Receita bruta' where id = $1`, [linha]),
    );
    expect(alterada.rowCount).toBe(1);
  });

  it('trocar a ordem de duas linhas na mesma transação é aceito (UNIQUE adiado ao COMMIT)', async () => {
    const organizacaoId = await criarEmpresa();
    const primeira = await inserirLinha({ organizacaoId, ordem: 10 });
    const segunda = await inserirLinha({ organizacaoId, ordem: 20 });
    await comoDonoEmTransacao(async (c) => {
      await c.query(`update linhas_dre set ordem = 20 where id = $1`, [primeira]);
      await c.query(`update linhas_dre set ordem = 10 where id = $1`, [segunda]);
    });
    const { rows } = await dono.query<{ id: string; ordem: number }>(
      `select id, ordem from linhas_dre where organizacao_id = $1 order by ordem`,
      [organizacaoId],
    );
    expect(rows.map((linha) => linha.id)).toEqual([segunda, primeira]);
  });

  it('ordem repetida na mesma empresa é recusada no COMMIT (23505); noutra empresa, aceita', async () => {
    const organizacaoId = await criarEmpresa();
    await inserirLinha({ organizacaoId, ordem: 7 });
    await expect(
      comoDonoEmTransacao(async (c) => {
        await inserirLinha({ organizacaoId, ordem: 7 }, c);
      }),
    ).rejects.toMatchObject({ code: '23505', constraint: 'linhas_dre_ordem_uk' });
    await expect(inserirLinha({ organizacaoId: await criarEmpresa(), ordem: 7 })).resolves.toBeTypeOf(
      'string',
    );
  });

  it('código repetido na mesma empresa é recusado (23505)', async () => {
    const organizacaoId = await criarEmpresa();
    await inserirLinha({ organizacaoId, codigo: 'RB' });
    await expect(inserirLinha({ organizacaoId, codigo: 'RB' })).rejects.toMatchObject({
      code: '23505',
      constraint: 'linhas_dre_codigo_uk',
    });
  });
});

describe('cadastros: hierarquia de categorias (gatilho categorias_conferir)', () => {
  it('categoria não pode ser pai de si mesma', async () => {
    const organizacaoId = await criarEmpresa();
    const id = randomUUID();
    await expect(inserirCategoria({ organizacaoId, id, paiId: id })).rejects.toMatchObject(
      recusa('categorias_pai_ck'),
    );
  });

  it('ciclo criado por UPDATE (A→B→C, A.pai = C) é recusado', async () => {
    const organizacaoId = await criarEmpresa();
    const a = await inserirCategoria({ organizacaoId });
    const b = await inserirCategoria({ organizacaoId, paiId: a });
    const c = await inserirCategoria({ organizacaoId, paiId: b });
    await expect(dono.query(`update categorias set pai_id = $2 where id = $1`, [a, c])).rejects.toMatchObject(
      recusa('categorias_sem_ciclo'),
    );
  });

  it('ciclo criado num INSERT de várias linhas é recusado', async () => {
    const organizacaoId = await criarEmpresa();
    const [x, y] = [randomUUID(), randomUUID()];
    await expect(
      dono.query(
        `insert into categorias (id, organizacao_id, codigo, nome, pai_id, natureza, analitica)
         values ($1, $3, $4, 'X', $2, 'despesa', false), ($2, $3, $5, 'Y', $1, 'despesa', false)`,
        [x, y, organizacaoId, randomUUID(), randomUUID()],
      ),
    ).rejects.toMatchObject(recusa('categorias_sem_ciclo'));
  });

  it('pai analítico é recusado (categorias_pai_sintetico)', async () => {
    const organizacaoId = await criarEmpresa();
    const pai = await inserirAnalitica({ organizacaoId });
    await expect(inserirCategoria({ organizacaoId, paiId: pai })).rejects.toMatchObject(
      recusa('categorias_pai_sintetico'),
    );
  });

  it('filha com natureza diferente da do pai é recusada (categorias_mesma_natureza)', async () => {
    const organizacaoId = await criarEmpresa();
    const pai = await inserirCategoria({ organizacaoId, natureza: 'receita' });
    await expect(inserirCategoria({ organizacaoId, paiId: pai, natureza: 'despesa' })).rejects.toMatchObject(
      recusa('categorias_mesma_natureza'),
    );
  });

  it('pai com filhas não vira analítico nem muda sozinho de natureza', async () => {
    const organizacaoId = await criarEmpresa();
    const pai = await inserirCategoria({ organizacaoId, natureza: 'despesa' });
    await inserirAnalitica({ organizacaoId, paiId: pai, natureza: 'despesa' });
    const linhaDreId = await inserirLinha({ organizacaoId });
    await expect(
      dono.query(`update categorias set analitica = true, linha_dre_id = $2 where id = $1`, [
        pai,
        linhaDreId,
      ]),
    ).rejects.toMatchObject(recusa('categorias_pai_sintetico'));
    await expect(
      dono.query(`update categorias set natureza = 'custo' where id = $1`, [pai]),
    ).rejects.toMatchObject(recusa('categorias_mesma_natureza'));
  });

  it('pai e filhas mudando de natureza no mesmo comando é aceito', async () => {
    const organizacaoId = await criarEmpresa();
    const pai = await inserirCategoria({ organizacaoId, natureza: 'despesa' });
    const filha = await inserirAnalitica({ organizacaoId, paiId: pai, natureza: 'despesa' });
    const resultado = await dono.query(
      `update categorias set natureza = 'custo' where id = any($1::uuid[])`,
      [[pai, filha]],
    );
    expect(resultado.rowCount).toBe(2);
  });

  it('desativar categoria com filha ativa é recusado; depois de desativar a filha, aceito', async () => {
    const organizacaoId = await criarEmpresa();
    const pai = await inserirCategoria({ organizacaoId });
    const filha = await inserirAnalitica({ organizacaoId, paiId: pai });
    const desativar = async (id: string): Promise<unknown> =>
      dono.query(`update categorias set ativo = false where id = $1`, [id]);
    await expect(desativar(pai)).rejects.toMatchObject(recusa('categorias_sem_filha_ativa'));
    await desativar(filha);
    await expect(desativar(pai)).resolves.toBeDefined();
  });

  it('filha ativa sob pai inativo é recusada (inserir e reativar); inativa é aceita', async () => {
    const organizacaoId = await criarEmpresa();
    const pai = await inserirCategoria({ organizacaoId, ativo: false });
    await expect(inserirCategoria({ organizacaoId, paiId: pai })).rejects.toMatchObject(
      recusa('categorias_pai_ativo'),
    );
    const filha = await inserirCategoria({ organizacaoId, paiId: pai, ativo: false });
    await expect(
      dono.query(`update categorias set ativo = true where id = $1`, [filha]),
    ).rejects.toMatchObject(recusa('categorias_pai_ativo'));
  });
});

describe('cadastros: hierarquia de centros de custo (gatilho centros_custo_conferir)', () => {
  it('centro não pode ser pai de si mesmo', async () => {
    const organizacaoId = await criarEmpresa();
    const id = await inserirCentro({ organizacaoId });
    await expect(
      dono.query(`update centros_custo set pai_id = id where id = $1`, [id]),
    ).rejects.toMatchObject(recusa('centros_custo_pai_ck'));
  });

  it('ciclo criado por UPDATE é recusado', async () => {
    const organizacaoId = await criarEmpresa();
    const a = await inserirCentro({ organizacaoId });
    const b = await inserirCentro({ organizacaoId, paiId: a });
    const c = await inserirCentro({ organizacaoId, paiId: b });
    await expect(
      dono.query(`update centros_custo set pai_id = $2 where id = $1`, [a, c]),
    ).rejects.toMatchObject(recusa('centros_custo_sem_ciclo'));
  });

  it('filho ativo sob pai inativo é recusado; desativar com filho ativo também', async () => {
    const organizacaoId = await criarEmpresa();
    const inativo = await inserirCentro({ organizacaoId, ativo: false });
    await expect(inserirCentro({ organizacaoId, paiId: inativo })).rejects.toMatchObject(
      recusa('centros_custo_pai_ativo'),
    );
    const pai = await inserirCentro({ organizacaoId });
    await inserirCentro({ organizacaoId, paiId: pai });
    await expect(
      dono.query(`update centros_custo set ativo = false where id = $1`, [pai]),
    ).rejects.toMatchObject(recusa('centros_custo_sem_filho_ativo'));
  });
});

describe('cadastros: corridas entre duas transações (trava da empresa nos gatilhos)', () => {
  it('duas transações formando ciclo (A.pai = B × B.pai = A): a segunda é recusada', async () => {
    const organizacaoId = await criarEmpresa();
    const a = await inserirCategoria({ organizacaoId });
    const b = await inserirCategoria({ organizacaoId });
    const erro = await emCorrida(
      { sql: `update categorias set pai_id = $2 where id = $1`, valores: [a, b] },
      { sql: `update categorias set pai_id = $2 where id = $1`, valores: [b, a] },
    );
    expect(erro).toMatchObject(recusa('categorias_sem_ciclo'));
    const { rows } = await dono.query<{ id: string; pai_id: string | null }>(
      `select id, pai_id from categorias where id = any($1::uuid[]) order by id`,
      [[a, b]],
    );
    expect(new Map(rows.map((linha) => [linha.id, linha.pai_id]))).toEqual(
      new Map([
        [a, b],
        [b, null],
      ]),
    );
  });

  it('inserir filha ativa × desativar o pai: a segunda é recusada (sem filha ativa)', async () => {
    const organizacaoId = await criarEmpresa();
    const pai = await inserirCategoria({ organizacaoId });
    const erro = await emCorrida(
      {
        sql: `insert into categorias (id, organizacao_id, codigo, nome, pai_id, natureza, analitica)
              values ($1, $2, $3, 'Filha', $4, 'despesa', false)`,
        valores: [randomUUID(), organizacaoId, randomUUID(), pai],
      },
      { sql: `update categorias set ativo = false where id = $1`, valores: [pai] },
    );
    expect(erro).toMatchObject(recusa('categorias_sem_filha_ativa'));
  });

  it('desativar o pai × inserir filha ativa: a segunda é recusada (pai ativo)', async () => {
    const organizacaoId = await criarEmpresa();
    const pai = await inserirCategoria({ organizacaoId });
    const erro = await emCorrida(
      { sql: `update categorias set ativo = false where id = $1`, valores: [pai] },
      {
        sql: `insert into categorias (id, organizacao_id, codigo, nome, pai_id, natureza, analitica)
              values ($1, $2, $3, 'Filha', $4, 'despesa', false)`,
        valores: [randomUUID(), organizacaoId, randomUUID(), pai],
      },
    );
    expect(erro).toMatchObject(recusa('categorias_pai_ativo'));
  });

  it('centros de custo: duas transações formando ciclo, a segunda é recusada', async () => {
    const organizacaoId = await criarEmpresa();
    const a = await inserirCentro({ organizacaoId });
    const b = await inserirCentro({ organizacaoId });
    const erro = await emCorrida(
      { sql: `update centros_custo set pai_id = $2 where id = $1`, valores: [a, b] },
      { sql: `update centros_custo set pai_id = $2 where id = $1`, valores: [b, a] },
    );
    expect(erro).toMatchObject(recusa('centros_custo_sem_ciclo'));
  });
});
