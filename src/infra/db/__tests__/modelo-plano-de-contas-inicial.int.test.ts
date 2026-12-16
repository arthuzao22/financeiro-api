// S3.2 · migration 04b modelo do plano de contas inicial (docs/04 P10, D44): o conteúdo inicial do
// modelo Zanart (12 linhas da DRE na ordem do docs/01 §5.5, 82 categorias, 62 analíticas, 11
// funções), o domínio aceitando o que os gatilhos aceitaram, e a coluna `funcao` (lista fechada, só
// em analítica, uma por função no modelo e por empresa, UPDATE liberado ao zflow_app).
// O modelo é global: aqui nada é gravado nele (as inserções que passariam ficam em transação
// desfeita; as recusadas não gravam nada).
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  type EntradaDoModelo,
  SINAIS_DE_LINHA_DRE,
  TIPOS_DE_LINHA_DRE,
} from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import { FUNCOES_DE_CATEGORIA } from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import { ModeloDoPlanoDeContas } from '../../../domain/plano-de-contas/modelo-do-plano-de-contas.js';
import { NATUREZAS } from '../../../domain/plano-de-contas/natureza.js';
import { comoApp, criarEmpresa, dono, encerrarPools, inserirCategoria } from './cenario-de-cadastros.js';

afterAll(async () => {
  await encerrarPools();
});

const recusa = (constraint: string): object => ({ code: '23514', constraint });
const duplicada = (constraint: string): object => ({ code: '23505', constraint });

/** Linhas da DRE do docs/01 §5.5, na ordem (as despesas operacionais abertas em três). */
const LINHAS_DO_5_5 = [
  ['receita_bruta', 'soma'],
  ['deducoes', 'soma'],
  ['receita_liquida', 'subtotal'],
  ['custos', 'soma'],
  ['lucro_bruto', 'subtotal'],
  ['despesas_pessoal', 'soma'],
  ['despesas_administrativas', 'soma'],
  ['despesas_comerciais', 'soma'],
  ['resultado_operacional', 'subtotal'],
  ['resultado_financeiro', 'soma'],
  ['impostos_lucro', 'soma'],
  ['resultado_liquido', 'subtotal'],
];

const ModeloLido = z.object({
  linhas: z.array(
    z.object({
      codigo: z.string(),
      nome: z.string(),
      ordem: z.number().int(),
      tipo: z.enum(TIPOS_DE_LINHA_DRE),
      sinal: z.enum(SINAIS_DE_LINHA_DRE).nullable(),
    }),
  ),
  categorias: z.array(
    z.object({
      codigo: z.string(),
      nome: z.string(),
      paiCodigo: z.string().nullable(),
      natureza: z.enum(NATUREZAS),
      analitica: z.boolean(),
      linhaDreCodigo: z.string().nullable(),
      funcao: z.enum(FUNCOES_DE_CATEGORIA).nullable(),
    }),
  ),
});

/** O modelo gravado, lido pelo dono, no formato do domínio (pai e linha pelo código). */
async function modeloGravado(): Promise<EntradaDoModelo> {
  const linhas = await dono.query(
    `select codigo, nome, ordem, tipo, sinal from modelo_linhas_dre order by ordem`,
  );
  const categorias = await dono.query(
    `select c.codigo, c.nome, p.codigo as "paiCodigo", c.natureza, c.analitica,
            l.codigo as "linhaDreCodigo", c.funcao
       from modelo_categorias c
       left join modelo_categorias p on p.id = c.pai_id
       left join modelo_linhas_dre l on l.id = c.linha_dre_id
      order by c.codigo collate "C"`,
  );
  return ModeloLido.parse({ linhas: linhas.rows, categorias: categorias.rows });
}

describe('modelo Zanart inicial (migration 04b, D44)', () => {
  it('existe com 12 linhas, 82 categorias, 62 analíticas e as 11 funções, uma vez cada', async () => {
    const modelo = await modeloGravado();
    expect(modelo.linhas).toHaveLength(12);
    expect(modelo.categorias).toHaveLength(82);
    expect(modelo.categorias.filter((c) => c.analitica)).toHaveLength(62);
    const funcoes = modelo.categorias.flatMap((c) => (c.funcao === null ? [] : [c.funcao]));
    expect([...funcoes].sort()).toEqual([...FUNCOES_DE_CATEGORIA].sort());
  });

  it('linhas da DRE na ordem do docs/01 §5.5, sinal só nas linhas soma', async () => {
    const { linhas } = await modeloGravado();
    expect(linhas.map((l) => [l.codigo, l.tipo])).toEqual(LINHAS_DO_5_5);
    for (const linha of linhas) expect(linha.sinal === null).toBe(linha.tipo === 'subtotal');
  });

  it('nenhuma categoria aponta linha subtotal', async () => {
    const { rows } = await dono.query<{ n: number }>(
      `select count(*)::int as n from modelo_categorias c
         join modelo_linhas_dre l on l.id = c.linha_dre_id where l.tipo = 'subtotal'`,
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('o domínio aceita o modelo gravado (ModeloDoPlanoDeContas.validar = gatilhos e CHECKs)', async () => {
    const validacao = ModeloDoPlanoDeContas.validar(await modeloGravado());
    expect(validacao.valido ? [] : validacao.problemas).toEqual([]);
  });
});

/** INSERT direto em modelo_categorias com função (sem pai, sem linha: patrimonial). */
async function inserirNoModelo(funcao: string, analitica: boolean): Promise<void> {
  await dono.query(
    `insert into modelo_categorias (id, codigo, nome, natureza, analitica, funcao)
     values ($1, $2, 'Com função', 'patrimonial', $3, $4)`,
    [randomUUID(), randomUUID(), analitica, funcao],
  );
}

describe('modelo_categorias.funcao (D44)', () => {
  it('modelo_categorias_funcao_ck: função fora da lista fechada', async () => {
    await expect(inserirNoModelo('juros', true)).rejects.toMatchObject(recusa('modelo_categorias_funcao_ck'));
  });

  it('modelo_categorias_funcao_analitica_ck: função em categoria sintética', async () => {
    await expect(inserirNoModelo('juros_pagos', false)).rejects.toMatchObject(
      recusa('modelo_categorias_funcao_analitica_ck'),
    );
  });

  it('modelo_categorias_funcao_uk: a função já usada no modelo não se repete (23505)', async () => {
    await expect(inserirNoModelo('emprestimo_intragrupo_concedido', true)).rejects.toMatchObject(
      duplicada('modelo_categorias_funcao_uk'),
    );
  });
});

/** INSERT direto em categorias da empresa com função (analítica patrimonial: sem linha da DRE). */
async function inserirComFuncao(organizacaoId: string, funcao: string, analitica = true): Promise<string> {
  const id = randomUUID();
  await dono.query(
    `insert into categorias (id, organizacao_id, codigo, nome, natureza, analitica, funcao)
     values ($1, $2, $3, 'Com função', 'patrimonial', $4, $5)`,
    [id, organizacaoId, randomUUID(), analitica, funcao],
  );
  return id;
}

describe('categorias.funcao da empresa (D44)', () => {
  it('categorias_funcao_ck: função fora da lista fechada', async () => {
    const empresa = await criarEmpresa();
    await expect(inserirComFuncao(empresa, 'juros')).rejects.toMatchObject(recusa('categorias_funcao_ck'));
  });

  it('categorias_funcao_analitica_ck: função em categoria sintética', async () => {
    const empresa = await criarEmpresa();
    await expect(inserirComFuncao(empresa, 'juros_pagos', false)).rejects.toMatchObject(
      recusa('categorias_funcao_analitica_ck'),
    );
  });

  it('categorias_funcao_uk: uma categoria por função na empresa; outra empresa usa a mesma', async () => {
    const [a, b] = [await criarEmpresa(), await criarEmpresa()];
    await inserirComFuncao(a, 'emprestimo_intragrupo_tomado');
    await expect(inserirComFuncao(a, 'emprestimo_intragrupo_tomado')).rejects.toMatchObject(
      duplicada('categorias_funcao_uk'),
    );
    await expect(inserirComFuncao(b, 'emprestimo_intragrupo_tomado')).resolves.toBeTypeOf('string');
  });

  it('categorias sem função não conflitam (NULLs distintos)', async () => {
    const empresa = await criarEmpresa();
    await inserirCategoria({ organizacaoId: empresa, natureza: 'patrimonial', analitica: true });
    await expect(
      inserirCategoria({ organizacaoId: empresa, natureza: 'patrimonial', analitica: true }),
    ).resolves.toBeTypeOf('string');
  });

  it('zflow_app reatribui a função (GRANT UPDATE em funcao), com o único valendo no UPDATE', async () => {
    const empresa = await criarEmpresa();
    const antiga = await inserirComFuncao(empresa, 'emprestimo_intragrupo_concedido');
    const nova = await inserirCategoria({ organizacaoId: empresa, natureza: 'patrimonial', analitica: true });
    const contexto = { organizacaoId: empresa };

    await expect(
      comoApp(contexto, async (c) =>
        c.query(`update categorias set funcao = 'emprestimo_intragrupo_concedido' where id = $1`, [nova]),
      ),
    ).rejects.toMatchObject(duplicada('categorias_funcao_uk'));

    const movidas = await comoApp(contexto, async (c) => {
      const tirada = await c.query(`update categorias set funcao = null where id = $1`, [antiga]);
      const posta = await c.query(
        `update categorias set funcao = 'emprestimo_intragrupo_concedido' where id = $1`,
        [nova],
      );
      return (tirada.rowCount ?? 0) + (posta.rowCount ?? 0);
    });
    expect(movidas).toBe(2);
    const { rows } = await dono.query<{ id: string }>(
      `select id from categorias where organizacao_id = $1 and funcao = 'emprestimo_intragrupo_concedido'`,
      [empresa],
    );
    expect(rows).toEqual([{ id: nova }]);
  });

  it('zflow_app não põe função em sintética nem fora da lista pelo UPDATE', async () => {
    const empresa = await criarEmpresa();
    const sintetica = await inserirCategoria({ organizacaoId: empresa, natureza: 'patrimonial' });
    const analitica = await inserirCategoria({
      organizacaoId: empresa,
      natureza: 'patrimonial',
      analitica: true,
    });
    const atualizar = async (id: string, funcao: string): Promise<unknown> =>
      comoApp({ organizacaoId: empresa }, async (c) =>
        c.query(`update categorias set funcao = $2 where id = $1`, [id, funcao]),
      );
    await expect(atualizar(sintetica, 'juros_pagos')).rejects.toMatchObject(
      recusa('categorias_funcao_analitica_ck'),
    );
    await expect(atualizar(analitica, 'juros')).rejects.toMatchObject(recusa('categorias_funcao_ck'));
  });
});
