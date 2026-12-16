// S3.5 · plano de contas e estrutura da DRE da empresa: caminho feliz de cada uma das 13 rotas e o
// 23505 adiado de `linhas_dre_ordem_uk` (SET CONSTRAINTS ... IMMEDIATE) traduzido para 409. As bordas
// (regras 422, corridas, idempotência, RLS, papéis) ficam com o QA.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { banco, encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { LinhasDreRepository } from '../repositories/linhas-dre.repository.js';
import { conflitoDoPlano } from '../services/conflitos-do-plano.js';
import { restricaoDaUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import {
  alterar,
  auditoriasDe,
  categoriaDe,
  categoriaDoCodigo,
  cenarioComPlano,
  leitura,
  linhaDe,
  linhaDoCodigo,
  listarCategorias,
  listarLinhas,
  postar,
  ROTA_CATEGORIAS,
  type CenarioDoPlano,
} from './cenario-de-plano-de-contas.js';

afterAll(encerrarTudo);

let app: Express;
let plano: CenarioDoPlano;

beforeAll(async () => {
  app = novaApp();
  plano = await cenarioComPlano(app);
});

describe('GET /categorias', () => {
  it('o plano copiado inteiro, em pré-ordem, com nível e ações', async () => {
    const categorias = await listarCategorias(app, plano.sessao);
    expect(categorias).toHaveLength(82);
    expect(categorias.slice(0, 2).map((c) => [c.codigo, c.nivel])).toEqual([
      ['1', 1],
      ['1.01', 2],
    ]);
    // Pré-ordem: o pai de cada categoria é a última anterior um nível acima.
    const ultimaPorNivel = new Map<number, string>();
    for (const categoria of categorias) {
      expect(categoria.paiId).toBe(ultimaPorNivel.get(categoria.nivel - 1) ?? null);
      ultimaPorNivel.set(categoria.nivel, categoria.id);
    }
    const aluguel = categorias.find((c) => c.codigo === '4.02.01');
    expect(aluguel?.acoesPermitidas).toEqual(['alterar', 'mover', 'desativar', 'atribuir_funcao']);
    expect(categorias.filter((c) => c.funcao !== null)).toHaveLength(11);
  });

  it('?ativo=false: só as inativas (nenhuma no plano recém-copiado)', async () => {
    const resposta = await leitura(request(app).get(ROTA_CATEGORIAS).query({ ativo: 'false' }), plano.sessao);
    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ dados: [] });
  });
});

describe('escritas de categoria', () => {
  it('POST cria analítica sob 4.02 com a linha de despesas administrativas: 201 e auditoria', async () => {
    const pai = await categoriaDoCodigo(app, plano.sessao, '4.02');
    const linha = await linhaDoCodigo(app, plano.sessao, 'despesas_administrativas');
    const corpo = {
      codigo: '4.02.90',
      nome: 'Assinaturas',
      paiId: pai.id,
      natureza: 'despesa',
      analitica: true,
      linhaDreId: linha.id,
    };

    const resposta = await postar(app, plano.sessao, { caminho: '/categorias', corpo });

    expect(resposta.status).toBe(201);
    const criada = categoriaDe(resposta);
    expect(criada).toMatchObject({ codigo: '4.02.90', nivel: 3, ativo: true, funcao: null, versao: 1 });
    const [auditoria] = await auditoriasDe('categoria', criada.id);
    expect(auditoria).toMatchObject({
      acao: 'categoria.criar',
      depois: { codigo: '4.02.90', linhaDreId: linha.id },
    });
  });

  it('PATCH, mover, desativar e ativar: 200, versão sobe e cada ação é auditada', async () => {
    const alvo = await categoriaDoCodigo(app, plano.sessao, '4.02.11');
    const destino = await categoriaDoCodigo(app, plano.sessao, '4.03');
    const caminho = `/categorias/${alvo.id}`;

    const alterada = await alterar(app, plano.sessao, {
      caminho,
      corpo: { versao: 1, nome: 'Outras despesas' },
    });
    expect(alterada.status).toBe(200);
    expect(categoriaDe(alterada)).toMatchObject({ nome: 'Outras despesas', versao: 2 });

    const movida = await postar(app, plano.sessao, {
      caminho: `${caminho}/mover`,
      corpo: { versao: 2, paiId: destino.id },
    });
    expect(movida.status).toBe(200);
    expect(categoriaDe(movida)).toMatchObject({ paiId: destino.id, nivel: 3, versao: 3 });

    const desativada = await postar(app, plano.sessao, {
      caminho: `${caminho}/desativar`,
      corpo: { versao: 3 },
    });
    expect(categoriaDe(desativada)).toMatchObject({
      ativo: false,
      acoesPermitidas: ['alterar', 'mover', 'ativar'],
    });

    const ativada = await postar(app, plano.sessao, { caminho: `${caminho}/ativar`, corpo: { versao: 4 } });
    expect(categoriaDe(ativada)).toMatchObject({ ativo: true, versao: 5 });

    const auditorias = await auditoriasDe('categoria', alvo.id);
    expect(auditorias.map((a) => a.acao)).toEqual([
      'categoria.alterar',
      'categoria.mover',
      'categoria.desativar',
      'categoria.ativar',
    ]);
    expect(auditorias[1]).toMatchObject({
      antes: { paiId: alvo.paiId, versao: 2 },
      depois: { paiId: destino.id, versao: 3 },
    });
  });

  it('atribuir-funcao leva juros_pagos de 5.02.01 para 5.02.06, auditado nas duas', async () => {
    const anterior = await categoriaDoCodigo(app, plano.sessao, '5.02.01');
    const alvo = await categoriaDoCodigo(app, plano.sessao, '5.02.06');

    const resposta = await postar(app, plano.sessao, {
      caminho: `/categorias/${alvo.id}/atribuir-funcao`,
      corpo: { versao: alvo.versao, funcao: 'juros_pagos' },
    });

    expect(resposta.status).toBe(200);
    expect(categoriaDe(resposta)).toMatchObject({ funcao: 'juros_pagos', versao: alvo.versao + 1 });
    expect(await categoriaDoCodigo(app, plano.sessao, '5.02.01')).toMatchObject({ funcao: null });
    expect(await auditoriasDe('categoria', alvo.id)).toMatchObject([
      { acao: 'categoria.atribuir_funcao', depois: { funcao: 'juros_pagos', retiradaDe: anterior.id } },
    ]);
    expect(await auditoriasDe('categoria', anterior.id)).toMatchObject([
      { acao: 'categoria.retirar_funcao', depois: { funcao: null, atribuidaA: alvo.id } },
    ]);
  });
});

describe('estrutura da DRE', () => {
  it('GET: as 12 linhas por ordem', async () => {
    const linhas = await listarLinhas(app, plano.sessao);
    expect(linhas).toHaveLength(12);
    expect(linhas.map((l) => l.ordem)).toEqual([...linhas.map((l) => l.ordem)].sort((a, b) => a - b));
    expect(linhas[0]).toMatchObject({
      codigo: 'receita_bruta',
      tipo: 'soma',
      acoesPermitidas: ['alterar', 'desativar'],
    });
  });

  it('POST, PATCH, desativar, ativar e reordenar: caminho feliz e auditoria', async () => {
    const corpo = {
      codigo: 'outras_despesas',
      nome: 'Outras despesas',
      ordem: 85,
      tipo: 'soma',
      sinal: 'negativo',
    };
    const criada = await postar(app, plano.sessao, { caminho: '/dre/estrutura', corpo });
    expect(criada.status).toBe(201);
    const linha = linhaDe(criada);
    const caminho = `/dre/estrutura/${linha.id}`;

    const alterada = await alterar(app, plano.sessao, { caminho, corpo: { versao: 1, sinal: 'misto' } });
    expect(linhaDe(alterada)).toMatchObject({ sinal: 'misto', versao: 2 });

    const desativada = await postar(app, plano.sessao, {
      caminho: `${caminho}/desativar`,
      corpo: { versao: 2 },
    });
    expect(linhaDe(desativada)).toMatchObject({ ativo: false, versao: 3 });
    const ativada = await postar(app, plano.sessao, { caminho: `${caminho}/ativar`, corpo: { versao: 3 } });
    expect(linhaDe(ativada)).toMatchObject({ ativo: true, versao: 4 });

    const comerciais = await linhaDoCodigo(app, plano.sessao, 'despesas_comerciais');
    const reordenada = await postar(app, plano.sessao, {
      caminho: '/dre/estrutura/reordenar',
      corpo: {
        linhas: [
          { id: linha.id, versao: 4, ordem: comerciais.ordem },
          { id: comerciais.id, versao: comerciais.versao, ordem: 85 },
        ],
      },
    });
    expect(reordenada.status).toBe(200);
    expect(await linhaDoCodigo(app, plano.sessao, 'outras_despesas')).toMatchObject({ ordem: 80, versao: 5 });
    expect(await linhaDoCodigo(app, plano.sessao, 'despesas_comerciais')).toMatchObject({ ordem: 85 });
    expect((await auditoriasDe('linha_dre', linha.id)).map((a) => a.acao)).toEqual([
      'linha_dre.criar',
      'linha_dre.alterar',
      'linha_dre.desativar',
      'linha_dre.ativar',
      'linha_dre.reordenar',
    ]);
  });
});

describe('linhas_dre_ordem_uk adiável', () => {
  it('o 23505 do SET CONSTRAINTS ... IMMEDIATE traz constraint.index = linhas_dre_ordem_uk e vira 409', async () => {
    const linhas = await listarLinhas(app, plano.sessao);
    const [primeira, segunda] = linhas;
    if (primeira === undefined || segunda === undefined) throw new Error('plano sem linhas');
    const repositorio = new LinhasDreRepository();
    const posicao = { id: segunda.id, versao: segunda.versao, ordem: primeira.ordem };

    const erro: unknown = await banco
      .comSistema(async (tx) => {
        await repositorio.reordenar(tx, plano.empresa, [posicao]);
        await repositorio.conferirOrdemUnica(tx);
      })
      .then(
        () => null,
        (falha: unknown) => falha,
      );

    expect(restricaoDaUnicidade(erro)).toBe('linhas_dre_ordem_uk');
    expect(conflitoDoPlano(erro)).toMatchObject({ status: 409, codigo: 'linha_dre_ordem_existente' });
    expect(await linhaDoCodigo(app, plano.sessao, segunda.codigo)).toMatchObject({ ordem: segunda.ordem });
  });
});
