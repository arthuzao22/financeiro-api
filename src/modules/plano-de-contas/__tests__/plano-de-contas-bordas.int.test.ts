// S3.5 · plano de contas e estrutura da DRE: corridas sob a trava da árvore (Promise.all), papéis
// (só cadastros.ver, sem cadastros.ver), idempotência, campo desconhecido, RLS entre empresas e o
// modelo Zanart intocado pelas edições da empresa.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { banco, encerrarTudo, entrar, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  agirNaCategoria,
  agirNaLinha,
  auditoriasDoPlano,
  categoriasNoBanco,
  categoriasPorCodigo,
  doCodigo,
  esperarErro,
  linhaSomaCriada,
  linhasPorCodigo,
} from './apoio-do-plano.js';
import {
  alterar,
  cenarioComPlano,
  escrita,
  leitura,
  listarCategorias,
  listarLinhas,
  postar,
  ROTA_CATEGORIAS,
  ROTA_ESTRUTURA,
  type Categoria,
  type CenarioDoPlano,
} from './cenario-de-plano-de-contas.js';

afterAll(encerrarTudo);

let app: Express;
let plano: CenarioDoPlano;

// App nova por teste: o limite de tentativas de login é por instância.
beforeEach(async () => {
  app = novaApp();
  plano = await cenarioComPlano(app);
});

async function cat(codigo: string): Promise<Categoria> {
  return doCodigo(await categoriasPorCodigo(app, plano.sessao), codigo);
}

function status(respostas: readonly Response[]): number[] {
  return respostas.map((resposta) => resposta.status).sort();
}

function recusada(respostas: readonly Response[]): Response {
  const achada = respostas.find((resposta) => resposta.status >= 400);
  if (achada === undefined) throw new Error('nenhuma resposta recusada');
  return achada;
}

describe('corridas: toda escrita do plano passa pela mesma trava da árvore', () => {
  it('mover cruzado (4.01 sob 4.02 e 4.02 sob 4.01) → um 200 e um 422 categoria_ciclo; sem ciclo gravado', async () => {
    const a = await cat('4.01');
    const b = await cat('4.02');

    const respostas = await Promise.all([
      agirNaCategoria(app, plano.sessao, { id: a.id, acao: 'mover', corpo: { versao: 1, paiId: b.id } }),
      agirNaCategoria(app, plano.sessao, { id: b.id, acao: 'mover', corpo: { versao: 1, paiId: a.id } }),
    ]);

    expect(status(respostas)).toEqual([200, 422]);
    expect(erroDe(recusada(respostas)).codigo).toBe('categoria_ciclo');
    const depois = [await cat('4.01'), await cat('4.02')];
    const raiz = await cat('4');
    expect(depois.filter((c) => c.paiId === raiz.id)).toHaveLength(1);
    expect(await listarCategorias(app, plano.sessao)).toHaveLength(82);
  });

  it('desativar a linha × criar categoria nela → só uma passa e nunca fica categoria ativa em linha inativa', async () => {
    const linha = await linhaSomaCriada(app, plano.sessao, { codigo: 'extra', ordem: 85 });
    const corpo = {
      codigo: '4.02.90',
      nome: 'Na linha extra',
      paiId: (await cat('4.02')).id,
      natureza: 'despesa',
      analitica: true,
      linhaDreId: linha.id,
    };

    const [desativar, criar] = await Promise.all([
      agirNaLinha(app, plano.sessao, { id: linha.id, acao: 'desativar', corpo: { versao: 1 } }),
      postar(app, plano.sessao, { caminho: '/categorias', corpo }),
    ]);

    const linhaAtiva = doCodigo(await linhasPorCodigo(app, plano.sessao), 'extra').ativo;
    const categoria = (await categoriasPorCodigo(app, plano.sessao)).get('4.02.90');
    if (linhaAtiva) {
      expect([criar.status, desativar.status, erroDe(desativar).codigo]).toEqual([
        201,
        422,
        'linha_dre_com_categoria_ativa',
      ]);
      expect(categoria?.ativo).toBe(true);
      return;
    }
    expect([desativar.status, criar.status, erroDe(criar).codigo]).toEqual([200, 422, 'linha_dre_inativa']);
    expect(categoria).toBeUndefined();
  });

  it('duas reordenações para a mesma ordem → um 200 e um 409 linha_dre_ordem_existente', async () => {
    const linhas = await linhasPorCodigo(app, plano.sessao);
    const custos = doCodigo(linhas, 'custos');
    const deducoes = doCodigo(linhas, 'deducoes');
    const mover = async (id: string): Promise<Response> =>
      postar(app, plano.sessao, {
        caminho: '/dre/estrutura/reordenar',
        corpo: { linhas: [{ id, versao: 1, ordem: 85 }] },
      });

    const respostas = await Promise.all([mover(custos.id), mover(deducoes.id)]);

    expect(status(respostas)).toEqual([200, 409]);
    expect(erroDe(recusada(respostas)).codigo).toBe('linha_dre_ordem_existente');
    const ordens = (await listarLinhas(app, plano.sessao)).map((l) => l.ordem);
    expect(new Set(ordens).size).toBe(12);
    expect(ordens.filter((ordem) => ordem === 85)).toHaveLength(1);
  });

  it('dois PATCH com a mesma versão → um 200 e um 409 estado_alterado; uma auditoria', async () => {
    const alvo = await cat('4.02.11');
    const caminho = `/categorias/${alvo.id}`;

    const respostas = await Promise.all([
      alterar(app, plano.sessao, { caminho, corpo: { versao: 1, nome: 'Uma' } }),
      alterar(app, plano.sessao, { caminho, corpo: { versao: 1, nome: 'Outra' } }),
    ]);

    expect(status(respostas)).toEqual([200, 409]);
    expect(erroDe(recusada(respostas)).codigo).toBe('estado_alterado');
    expect(await cat('4.02.11')).toMatchObject({ versao: 2 });
    expect(await auditoriasDoPlano(plano.empresa)).toBe(1);
  });

  it('dois POST com o mesmo código → um 201 e um 409 categoria_codigo_existente', async () => {
    const linha = doCodigo(await linhasPorCodigo(app, plano.sessao), 'despesas_administrativas');
    const corpo = {
      codigo: '4.02.90',
      nome: 'Dupla',
      paiId: (await cat('4.02')).id,
      natureza: 'despesa',
      analitica: true,
      linhaDreId: linha.id,
    };

    const respostas = await Promise.all([
      postar(app, plano.sessao, { caminho: '/categorias', corpo }),
      postar(app, plano.sessao, { caminho: '/categorias', corpo }),
    ]);

    expect(status(respostas)).toEqual([201, 409]);
    expect(erroDe(recusada(respostas)).codigo).toBe('categoria_codigo_existente');
    expect(await categoriasNoBanco(plano.empresa)).toBe(83);
  });

  it('a mesma função atribuída a duas categorias ao mesmo tempo → ambas 200 em série, uma dona só no fim', async () => {
    const alvos = [await cat('5.02.04'), await cat('5.02.06')];

    const respostas = await Promise.all(
      alvos.map(async (alvo) =>
        agirNaCategoria(app, plano.sessao, {
          id: alvo.id,
          acao: 'atribuir-funcao',
          corpo: { versao: 1, funcao: 'juros_pagos' },
        }),
      ),
    );

    expect(status(respostas)).toEqual([200, 200]);
    const donas = (await listarCategorias(app, plano.sessao)).filter((c) => c.funcao === 'juros_pagos');
    expect(donas).toHaveLength(1);
    expect(alvos.map((a) => a.id)).toContain(donas[0]?.id);
  });
});

describe('papéis', () => {
  async function escritasDe(sessao: typeof plano.sessao): Promise<Response[]> {
    const categoria = await cat('4.02.11');
    const linha = doCodigo(await linhasPorCodigo(app, plano.sessao), 'custos');
    const sobCategoria = (acao: string, corpo: object): Promise<Response> =>
      agirNaCategoria(app, sessao, { id: categoria.id, acao, corpo });
    return [
      await postar(app, sessao, { caminho: '/categorias', corpo: { codigo: 'x' } }),
      await alterar(app, sessao, { caminho: `/categorias/${categoria.id}`, corpo: { versao: 1, nome: 'X' } }),
      await sobCategoria('mover', { versao: 1, paiId: null }),
      await sobCategoria('desativar', { versao: 1 }),
      await sobCategoria('ativar', { versao: 1 }),
      await sobCategoria('atribuir-funcao', { versao: 1, funcao: 'juros_pagos' }),
      await postar(app, sessao, { caminho: '/dre/estrutura', corpo: { codigo: 'x' } }),
      await alterar(app, sessao, { caminho: `/dre/estrutura/${linha.id}`, corpo: { versao: 1, nome: 'X' } }),
      await agirNaLinha(app, sessao, { id: linha.id, acao: 'desativar', corpo: { versao: 1 } }),
      await agirNaLinha(app, sessao, { id: linha.id, acao: 'ativar', corpo: { versao: 1 } }),
      await postar(app, sessao, {
        caminho: '/dre/estrutura/reordenar',
        corpo: { linhas: [{ id: linha.id, versao: 1, ordem: 45 }] },
      }),
    ];
  }

  it('só cadastros.ver (operador) → 403 sem_permissao nas 11 escritas, sem efeito', async () => {
    const operador = await entrar(app, (await criarMembro(plano.empresa, { papel: 'operador' })).email);

    const respostas = await escritasDe(operador);

    expect(respostas).toHaveLength(11);
    for (const resposta of respostas) {
      expect(resposta.status).toBe(403);
      expect(erroDe(resposta)).toMatchObject({
        codigo: 'sem_permissao',
        detalhes: { permissao: 'cadastros.gerenciar' },
      });
    }
    expect(await auditoriasDoPlano(plano.empresa)).toBe(0);
    expect(await categoriasNoBanco(plano.empresa)).toBe(82);
  });

  it('só cadastros.ver: GETs 200 com acoesPermitidas vazias em categorias e linhas', async () => {
    const operador = await entrar(app, (await criarMembro(plano.empresa, { papel: 'operador' })).email);

    const categorias = await listarCategorias(app, operador);
    const linhas = await listarLinhas(app, operador);

    expect(categorias).toHaveLength(82);
    expect(linhas).toHaveLength(12);
    expect([...categorias, ...linhas].every((item) => item.acoesPermitidas.length === 0)).toBe(true);
  });

  it('sem cadastros.ver (negada) → 403 sem_permissao nos dois GETs', async () => {
    const membro = await criarMembro(plano.empresa, { papel: 'leitura', negadas: ['cadastros.ver'] });
    const semVer = await entrar(app, membro.email);

    for (const rota of [ROTA_CATEGORIAS, ROTA_ESTRUTURA]) {
      const resposta = await leitura(request(app).get(rota), semVer);
      esperarErro(resposta, { status: 403, codigo: 'sem_permissao' });
    }
  });
});

describe('idempotência', () => {
  const corpoDaCategoria = async (): Promise<object> => ({
    codigo: '4.02.90',
    nome: 'Idempotente',
    paiId: (await cat('4.02')).id,
    natureza: 'despesa',
    analitica: true,
    linhaDreId: doCodigo(await linhasPorCodigo(app, plano.sessao), 'despesas_administrativas').id,
  });

  it('replay do POST /categorias → mesma resposta, uma categoria e uma auditoria', async () => {
    const chave = novaChave('plano');
    const corpo = await corpoDaCategoria();
    const enviar = async (): Promise<Response> =>
      escrita(request(app).post(ROTA_CATEGORIAS), plano.sessao, chave).send(corpo);

    const primeira = await enviar();
    const replay = await enviar();

    expect([primeira.status, replay.status]).toEqual([201, 201]);
    expect(replay.body).toEqual(primeira.body);
    expect(await categoriasNoBanco(plano.empresa)).toBe(83);
    expect(await auditoriasDoPlano(plano.empresa)).toBe(1);
  });

  it('mesma chave com outro corpo → 409 idempotencia_conflito, sem segunda categoria', async () => {
    const chave = novaChave('plano');
    const corpo = await corpoDaCategoria();
    await escrita(request(app).post(ROTA_CATEGORIAS), plano.sessao, chave).send(corpo);

    const conflito = await escrita(request(app).post(ROTA_CATEGORIAS), plano.sessao, chave).send({
      ...corpo,
      codigo: '4.02.91',
    });

    esperarErro(conflito, { status: 409, codigo: 'idempotencia_conflito' });
    expect(await categoriasNoBanco(plano.empresa)).toBe(83);
  });

  it('replay do reordenar não move de novo (versões e auditoria de uma vez só)', async () => {
    const custos = doCodigo(await linhasPorCodigo(app, plano.sessao), 'custos');
    const chave = novaChave('plano');
    const enviar = async (): Promise<Response> =>
      escrita(request(app).post(`${ROTA_ESTRUTURA}/reordenar`), plano.sessao, chave).send({
        linhas: [{ id: custos.id, versao: 1, ordem: 45 }],
      });

    const primeira = await enviar();
    const replay = await enviar();

    expect([primeira.status, replay.status]).toEqual([200, 200]);
    expect(doCodigo(await linhasPorCodigo(app, plano.sessao), 'custos')).toMatchObject({
      ordem: 45,
      versao: 2,
    });
    expect(await auditoriasDoPlano(plano.empresa)).toBe(1);
  });

  it('sem Idempotency-Key → 400 idempotency_key_obrigatoria', async () => {
    const resposta = await leitura(request(app).post(ROTA_CATEGORIAS), plano.sessao).send(
      await corpoDaCategoria(),
    );
    esperarErro(resposta, { status: 400, codigo: 'idempotency_key_obrigatoria' });
    expect(await categoriasNoBanco(plano.empresa)).toBe(82);
  });
});

describe('campo desconhecido → 400 validacao (corpos .strict())', () => {
  it('funcao no POST, paiId e ativo no PATCH, codigo no mover, ativo no POST da linha', async () => {
    const categoria = await cat('5.02.04');
    const linha = doCodigo(await linhasPorCodigo(app, plano.sessao), 'custos');
    const corpoValido = {
      codigo: '5.02.90',
      nome: 'X',
      paiId: (await cat('5.02')).id,
      natureza: 'financeira',
      analitica: true,
      linhaDreId: linha.id,
    };

    const respostas = [
      await postar(app, plano.sessao, {
        caminho: '/categorias',
        corpo: { ...corpoValido, funcao: 'juros_pagos' },
      }),
      await alterar(app, plano.sessao, {
        caminho: `/categorias/${categoria.id}`,
        corpo: { versao: 1, paiId: null },
      }),
      await alterar(app, plano.sessao, {
        caminho: `/categorias/${categoria.id}`,
        corpo: { versao: 1, ativo: false },
      }),
      await agirNaCategoria(app, plano.sessao, {
        id: categoria.id,
        acao: 'mover',
        corpo: { versao: 1, paiId: null, codigo: 'x' },
      }),
      await postar(app, plano.sessao, {
        caminho: '/dre/estrutura',
        corpo: { codigo: 'y', nome: 'Y', ordem: 85, tipo: 'soma', sinal: 'negativo', ativo: false },
      }),
      await alterar(app, plano.sessao, { caminho: `/categorias/${categoria.id}`, corpo: { versao: 1 } }),
    ];

    for (const resposta of respostas) esperarErro(resposta, { status: 400, codigo: 'validacao' });
    expect(await auditoriasDoPlano(plano.empresa)).toBe(0);
  });
});

describe('isolamento entre empresas', () => {
  it('RLS: B não lê nem altera o plano de A (ids disjuntos, 0 linhas no banco, 404 nas escritas)', async () => {
    const b = await cenarioComPlano(app);
    const deA = await cat('4.02.11');
    const linhaDeA = doCodigo(await linhasPorCodigo(app, plano.sessao), 'custos');
    const idsDeA = new Set((await listarCategorias(app, plano.sessao)).map((c) => c.id));

    const idsDeB = (await listarCategorias(app, b.sessao)).map((c) => c.id);
    const vistasPorB = await banco.comTenant(
      { organizacaoId: b.empresa, usuarioId: b.usuarioId },
      async (tx) =>
        tx.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total FROM categorias WHERE organizacao_id = ${plano.empresa}::uuid`,
    );
    const respostas = [
      await alterar(app, b.sessao, {
        caminho: `/categorias/${deA.id}`,
        corpo: { versao: 1, nome: 'Invadida' },
      }),
      await agirNaCategoria(app, b.sessao, { id: deA.id, acao: 'desativar', corpo: { versao: 1 } }),
      await alterar(app, b.sessao, {
        caminho: `/dre/estrutura/${linhaDeA.id}`,
        corpo: { versao: 1, nome: 'X' },
      }),
      await agirNaLinha(app, b.sessao, { id: linhaDeA.id, acao: 'desativar', corpo: { versao: 1 } }),
    ];

    expect(idsDeB.some((id) => idsDeA.has(id))).toBe(false);
    expect(vistasPorB).toEqual([{ total: 0 }]);
    for (const resposta of respostas) esperarErro(resposta, { status: 404, codigo: 'nao_encontrado' });
    expect(await cat('4.02.11')).toMatchObject({
      nome: 'Outras despesas administrativas',
      ativo: true,
      versao: 1,
    });
    expect(await auditoriasDoPlano(plano.empresa)).toBe(0);
  });

  it('editar o plano da empresa não toca o modelo Zanart nem o plano de outra empresa', async () => {
    const alvo = await cat('4.02.01');
    await alterar(app, plano.sessao, {
      caminho: `/categorias/${alvo.id}`,
      corpo: { versao: 1, nome: 'Aluguel' },
    });
    await agirNaCategoria(app, plano.sessao, { id: alvo.id, acao: 'desativar', corpo: { versao: 2 } });

    const [modelo] = await banco.comSistema(
      async (tx) =>
        tx.$queryRaw<{ nome: string }[]>`SELECT nome FROM modelo_categorias WHERE codigo = '4.02.01'`,
    );
    const outra = await cenarioComPlano(app);

    expect(modelo?.nome).toBe('Aluguel e condomínio');
    expect(doCodigo(await categoriasPorCodigo(app, outra.sessao), '4.02.01')).toMatchObject({
      nome: 'Aluguel e condomínio',
      ativo: true,
      versao: 1,
    });
  });
});
