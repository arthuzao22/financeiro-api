// S4.F1 · D56 (P-36): PATCH /categorias/:id recusa mudar analitica ou natureza de categoria que está
// no rateio de título não cancelado da empresa (422 categoria_em_uso, nada gravado nem auditado).
// Nome, código e linha da DRE, desativar e categoria só em título cancelado seguem livres.
import type { Express } from 'express';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import type { Executor } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  cancelarTitulo,
  inserirParcela,
  inserirRateio,
  inserirTitulo,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { banco, encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { editarDurante } from '../../titulos/__tests__/apoio-de-edicao.js';
import { corpoDe, existente } from '../../titulos/__tests__/apoio-de-titulos.js';
import { criar, referencias, type Referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  agirNaCategoria,
  auditoriasDoPlano,
  categoriaCriada,
  esperarRegra,
  linhaSomaCriada,
} from './apoio-do-plano.js';
import { RECUSA_CATEGORIA_EM_USO, traduzindoConflitos } from '../services/conflitos-do-plano.js';
import {
  alterar,
  auditoriasDe,
  categoriaDe,
  listarCategorias,
  type Categoria,
} from './cenario-de-plano-de-contas.js';

afterAll(async () => {
  await encerrarPools();
  await encerrarTudo();
});

let app: Express;

beforeEach(() => {
  app = novaApp();
});

/** As referências dos títulos (duas analíticas de despesa na versão 1) e um título com a 1ª no rateio. */
async function categoriaNoRateio(opcoes: { cancelado: boolean }): Promise<Referencias> {
  const ref = await referencias(app);
  const { tituloId } = await existente(ref);
  await inserirRateio({
    organizacaoId: ref.empresa,
    tituloId,
    categoriaId: ref.categorias[0],
    valor: '1000.00',
  });
  if (opcoes.cancelado) await cancelarTitulo(tituloId);
  return ref;
}

async function patch(ref: Referencias, corpo: object): ReturnType<typeof alterar> {
  return alterar(app, ref.sessao, { caminho: `/categorias/${ref.categorias[0]}`, corpo });
}

/** A 1ª categoria das referências como a listagem a devolve (leitura, sem escrever). */
async function disputada(ref: Referencias): Promise<Categoria> {
  const achada = (await listarCategorias(app, ref.sessao)).find((c) => c.id === ref.categorias[0]);
  if (achada === undefined) throw new Error('categoria disputada não listada');
  return achada;
}

const VIRAR_SINTETICA = { versao: 1, analitica: false, linhaDreId: null };
const TROCAR_NATUREZA = { versao: 1, natureza: 'custo' };

describe('D56 (P-36): categoria no rateio de título não cancelado', () => {
  it.each([
    ['virar sintética', VIRAR_SINTETICA],
    ['trocar a natureza', TROCAR_NATUREZA],
  ])('RN-02: %s → 422 categoria_em_uso, sem gravar nem auditar', async (_caso, corpo) => {
    const ref = await categoriaNoRateio({ cancelado: false });

    const resposta = await patch(ref, corpo);

    esperarRegra(resposta, 'categoria_em_uso');
    expect(erroDe(resposta).detalhes).toEqual({});
    expect(await disputada(ref)).toMatchObject({ analitica: true, natureza: 'despesa', versao: 1 });
    expect(await auditoriasDoPlano(ref.empresa)).toBe(0);
  });

  it('nome, código e linha da DRE seguem livres (D47 a) → 200 e auditado', async () => {
    const ref = await categoriaNoRateio({ cancelado: false });
    const outraLinha = await linhaSomaCriada(app, ref.sessao, { codigo: 'ocupacao', ordem: 20 });

    const resposta = await patch(ref, {
      versao: 1,
      nome: 'Aluguel da loja',
      codigo: '3.09',
      linhaDreId: outraLinha.id,
    });

    expect(resposta.status).toBe(200);
    expect(categoriaDe(resposta)).toMatchObject({
      nome: 'Aluguel da loja',
      codigo: '3.09',
      linhaDreId: outraLinha.id,
      natureza: 'despesa',
      analitica: true,
      versao: 2,
    });
    expect((await auditoriasDe('categoria', ref.categorias[0])).map((a) => a.acao)).toEqual([
      'categoria.alterar',
    ]);
  });

  it('D56 (P-36): desativar e ativar de novo seguem livres → 200', async () => {
    const ref = await categoriaNoRateio({ cancelado: false });

    const resposta = await agirNaCategoria(app, ref.sessao, {
      id: ref.categorias[0],
      acao: 'desativar',
      corpo: { versao: 1 },
    });

    expect(resposta.status).toBe(200);
    expect(categoriaDe(resposta)).toMatchObject({ ativo: false, versao: 2 });
    const ativada = await agirNaCategoria(app, ref.sessao, {
      id: ref.categorias[0],
      acao: 'ativar',
      corpo: { versao: 2 },
    });
    expect(ativada.status, JSON.stringify(ativada.body)).toBe(200);
    expect(categoriaDe(ativada)).toMatchObject({ ativo: true, analitica: true, versao: 3 });
  });

  it('D56 (P-36): mover para um pai sintético da mesma natureza segue livre → 200', async () => {
    const ref = await categoriaNoRateio({ cancelado: false });
    const pai = await categoriaCriada(app, ref.sessao, {
      codigo: '3',
      nome: 'Despesas gerais',
      paiId: null,
      natureza: 'despesa',
      analitica: false,
      linhaDreId: null,
    });

    const resposta = await agirNaCategoria(app, ref.sessao, {
      id: ref.categorias[0],
      acao: 'mover',
      corpo: { versao: 1, paiId: pai.id },
    });

    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    expect(categoriaDe(resposta)).toMatchObject({ paiId: pai.id, analitica: true, versao: 2 });
  });

  it('sem mudança real (mesma natureza e analítica) → 200 sem gravar', async () => {
    const ref = await categoriaNoRateio({ cancelado: false });

    const resposta = await patch(ref, { versao: 1, natureza: 'despesa', analitica: true });

    expect(resposta.status).toBe(200);
    expect(categoriaDe(resposta).versao).toBe(1);
    expect(await auditoriasDoPlano(ref.empresa)).toBe(0);
  });
});

describe('D56 (P-36): categoria sem uso vivo muda natureza e analítica', () => {
  it('só no rateio de título cancelado → 200', async () => {
    const ref = await categoriaNoRateio({ cancelado: true });

    const resposta = await patch(ref, VIRAR_SINTETICA);

    expect(resposta.status).toBe(200);
    expect(categoriaDe(resposta)).toMatchObject({ analitica: false, linhaDreId: null, versao: 2 });
  });

  it('a outra categoria da empresa, sem rateio → 200 (natureza trocada)', async () => {
    const ref = await categoriaNoRateio({ cancelado: false });

    const resposta = await alterar(app, ref.sessao, {
      caminho: `/categorias/${ref.categorias[1]}`,
      corpo: TROCAR_NATUREZA,
    });

    expect(resposta.status).toBe(200);
    expect(categoriaDe(resposta)).toMatchObject({ natureza: 'custo', versao: 2 });
  });
});

/** Uma escrita como a aplicação (RLS da empresa do ator), pelo tradutor do plano. */
async function gravarComo(
  ator: { readonly organizacaoId: string; readonly usuarioId: string },
  sql: Prisma.Sql,
): Promise<number> {
  return banco.comTenant(ator, async (tx) => traduzindoConflitos(async () => tx.$executeRaw(sql)));
}

describe('D56 (P-36): gatilho categorias_em_uso (rede de segurança) pelo tradutor do plano', () => {
  it('o texto da constante existe na função categorias_em_uso do banco', async () => {
    const { rows } = await dono.query<{ corpo: string }>(
      `select string_agg(prosrc, ' ') as corpo from pg_proc where proname = 'categorias_em_uso'`,
    );
    expect(rows[0]?.corpo ?? '').toContain(`'${RECUSA_CATEGORIA_EM_USO}'`);
  });

  it('UPDATE direto da natureza (sem a conferência do service) → 422 categoria_em_uso', async () => {
    const ref = await categoriaNoRateio({ cancelado: false });
    const ator = { organizacaoId: ref.empresa, usuarioId: ref.usuarioId };
    const atualizacao = Prisma.sql`
      update categorias set natureza = 'custo' where id = ${ref.categorias[0]}::uuid`;

    const gravacao = gravarComo(ator, atualizacao);

    await expect(gravacao).rejects.toMatchObject({ status: 422, codigo: 'categoria_em_uso' });
  });
});

/** Outra transação trava a categoria FOR SHARE (como a criação de título) e grava um título com ela no rateio. */
async function tituloEmParalelo(ref: Referencias, conexao: Executor): Promise<void> {
  await conexao.query(`select id from categorias where id = $1 for share`, [ref.categorias[0]]);
  const base = { organizacaoId: ref.empresa, valor: '1000.00' };
  const tituloId = await inserirTitulo(
    { organizacaoId: ref.empresa, pessoaId: ref.pessoaId, criadoPor: ref.usuarioId, valorTotal: base.valor },
    conexao,
  );
  await inserirParcela({ ...base, tituloId, vencimento: '2027-03-10' }, conexao);
  await inserirRateio({ ...base, tituloId, categoriaId: ref.categorias[0] }, conexao);
}

/** Outra transação vira a categoria sintética e segura a linha até o COMMIT. */
async function sinteticaEmParalelo(ref: Referencias, conexao: Executor): Promise<void> {
  await conexao.query(
    `update categorias set analitica = false, linha_dre_id = null, versao = versao + 1 where id = $1`,
    [ref.categorias[0]],
  );
}

describe('D56 (P-36): corrida determinística (a outra transação segura a trava até o COMMIT)', () => {
  it('RN-02: rateio gravado sem COMMIT → o PATCH virando sintética espera e, depois do COMMIT, 422 categoria_em_uso', async () => {
    const ref = await referencias(app);

    const resposta = await editarDurante(
      async (conexao) => tituloEmParalelo(ref, conexao),
      async () => patch(ref, VIRAR_SINTETICA),
    );

    esperarRegra(resposta, 'categoria_em_uso');
    expect(await disputada(ref)).toMatchObject({ analitica: true, versao: 1 });
    expect(await auditoriasDoPlano(ref.empresa)).toBe(0);
  });

  it('RN-02: PATCH virando sintética confirmado antes → POST /titulos com ela no rateio → 422 categoria_sintetica', async () => {
    const ref = await referencias(app);
    expect((await patch(ref, VIRAR_SINTETICA)).status).toBe(200);

    const resposta = await criar(app, ref.sessao, corpoDe(ref, '1000.00', '2027-03-10'));

    esperarRegra(resposta, 'categoria_sintetica');
    expect(erroDe(resposta).detalhes).toEqual({ categoriaIds: [ref.categorias[0]] });
  });

  it('RN-02: categoria virando sintética sem COMMIT → POST /titulos espera e, depois do COMMIT, 422 categoria_sintetica', async () => {
    const ref = await referencias(app);

    const resposta = await editarDurante(
      async (conexao) => sinteticaEmParalelo(ref, conexao),
      async () => criar(app, ref.sessao, corpoDe(ref, '1000.00', '2027-03-10')),
    );

    esperarRegra(resposta, 'categoria_sintetica');
    expect(erroDe(resposta).detalhes).toEqual({ categoriaIds: [ref.categorias[0]] });
  });
});
