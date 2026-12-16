// S3.5 · /dre/estrutura: bordas (código e ordem únicos, sinal × tipo, campos fora do PATCH,
// desativar linha com categoria ativa, reordenar: troca, colisão, id de outra empresa, versão velha,
// repetição e sem mudança). O caminho feliz de cada rota está no smoke.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import {
  agirNaCategoria,
  agirNaLinha,
  auditoriasDoPlano,
  categoriasPorCodigo,
  doCodigo,
  esperarErro,
  esperarRegra,
  linhaSomaCriada,
  linhasNoBanco,
  linhasPorCodigo,
} from './apoio-do-plano.js';
import {
  alterar,
  auditoriasDe,
  cenarioComPlano,
  leitura,
  linhaDe,
  listarLinhas,
  LinhasResposta,
  postar,
  ROTA_ESTRUTURA,
  type CenarioDoPlano,
  type LinhaDre,
} from './cenario-de-plano-de-contas.js';

afterAll(encerrarTudo);

let app: Express;
let plano: CenarioDoPlano;

// App nova por teste: o limite de tentativas de login é por instância.
beforeEach(async () => {
  app = novaApp();
  plano = await cenarioComPlano(app);
});

async function linha(codigo: string): Promise<LinhaDre> {
  return doCodigo(await linhasPorCodigo(app, plano.sessao), codigo);
}

async function reordenar(linhas: readonly object[]): Promise<request.Response> {
  return postar(app, plano.sessao, { caminho: '/dre/estrutura/reordenar', corpo: { linhas } });
}

const NOVA = { codigo: 'outras', nome: 'Outras', ordem: 85, tipo: 'soma', sinal: 'negativo' };

describe('GET /dre/estrutura', () => {
  it('?ativo filtra a situação mantendo a ordem', async () => {
    const nova = await linhaSomaCriada(app, plano.sessao, { codigo: 'extra', ordem: 85 });
    await agirNaLinha(app, plano.sessao, { id: nova.id, acao: 'desativar', corpo: { versao: 1 } });

    const inativas = await listarLinhas(app, plano.sessao, { ativo: 'false' });
    const ativas = await listarLinhas(app, plano.sessao, { ativo: 'true' });

    expect(inativas.map((l) => [l.codigo, l.acoesPermitidas])).toEqual([['extra', ['alterar', 'ativar']]]);
    expect(ativas).toHaveLength(12);
    expect(ativas.map((l) => l.ordem)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]);
  });
});

describe('POST /dre/estrutura', () => {
  it('código repetido (inclusive de linha inativa) → 409 linha_dre_codigo_existente', async () => {
    const inativa = await linhaSomaCriada(app, plano.sessao, { codigo: 'extra', ordem: 85 });
    await agirNaLinha(app, plano.sessao, { id: inativa.id, acao: 'desativar', corpo: { versao: 1 } });

    for (const codigo of ['custos', 'extra']) {
      const resposta = await postar(app, plano.sessao, {
        caminho: '/dre/estrutura',
        corpo: { ...NOVA, codigo, ordem: 86 },
      });
      esperarErro(resposta, { status: 409, codigo: 'linha_dre_codigo_existente' });
    }
    expect(await linhasNoBanco(plano.empresa)).toBe(13);
  });

  it('ordem repetida (inclusive de linha inativa) → 409 linha_dre_ordem_existente', async () => {
    const inativa = await linhaSomaCriada(app, plano.sessao, { codigo: 'extra', ordem: 85 });
    await agirNaLinha(app, plano.sessao, { id: inativa.id, acao: 'desativar', corpo: { versao: 1 } });

    for (const ordem of [70, 85]) {
      const resposta = await postar(app, plano.sessao, {
        caminho: '/dre/estrutura',
        corpo: { ...NOVA, ordem },
      });
      esperarErro(resposta, { status: 409, codigo: 'linha_dre_ordem_existente' });
    }
    expect(await linhasNoBanco(plano.empresa)).toBe(13);
  });

  it('sinal × tipo e limites da ordem → 400 validacao', async () => {
    const invalidos = [
      { ...NOVA, tipo: 'subtotal' },
      { ...NOVA, sinal: null },
      { ...NOVA, ordem: 0 },
      { ...NOVA, ordem: 1000 },
      { ...NOVA, codigo: '-comeca-com-traco' },
    ];
    for (const corpo of invalidos) {
      esperarErro(await postar(app, plano.sessao, { caminho: '/dre/estrutura', corpo }), {
        status: 400,
        codigo: 'validacao',
      });
    }
    expect(await linhasNoBanco(plano.empresa)).toBe(12);
  });
});

describe('PATCH /dre/estrutura/:id', () => {
  it('sinal em subtotal e sinal null em soma → 422 linha_dre_sinal_incompativel', async () => {
    const subtotal = await linha('receita_liquida');
    const soma = await linha('custos');

    esperarRegra(
      await alterar(app, plano.sessao, {
        caminho: `/dre/estrutura/${subtotal.id}`,
        corpo: { versao: 1, sinal: 'positivo' },
      }),
      'linha_dre_sinal_incompativel',
    );
    esperarRegra(
      await alterar(app, plano.sessao, {
        caminho: `/dre/estrutura/${soma.id}`,
        corpo: { versao: 1, sinal: null },
      }),
      'linha_dre_sinal_incompativel',
    );
    expect(await auditoriasDoPlano(plano.empresa)).toBe(0);
  });

  it('tipo ou ordem no corpo → 400 (o tipo não muda; a ordem só por reordenar)', async () => {
    const alvo = await linha('custos');
    for (const corpo of [
      { versao: 1, tipo: 'subtotal' },
      { versao: 1, ordem: 45 },
    ]) {
      const resposta = await alterar(app, plano.sessao, { caminho: `/dre/estrutura/${alvo.id}`, corpo });
      esperarErro(resposta, { status: 400, codigo: 'validacao' });
    }
    expect(await linha('custos')).toMatchObject({ tipo: 'soma', ordem: 40, versao: 1 });
  });

  it('código de outra linha → 409 linha_dre_codigo_existente', async () => {
    const alvo = await linha('custos');
    const resposta = await alterar(app, plano.sessao, {
      caminho: `/dre/estrutura/${alvo.id}`,
      corpo: { versao: 1, codigo: 'deducoes' },
    });
    esperarErro(resposta, { status: 409, codigo: 'linha_dre_codigo_existente' });
  });

  it('RN-18: sem mudança → 200 mesma versão e sem auditoria; com mudança audita só o campo', async () => {
    const alvo = await linha('custos');
    const caminho = `/dre/estrutura/${alvo.id}`;

    const igual = await alterar(app, plano.sessao, { caminho, corpo: { versao: 1, sinal: 'negativo' } });
    const nome = await alterar(app, plano.sessao, { caminho, corpo: { versao: 1, nome: 'Custos diretos' } });

    expect(linhaDe(igual)).toMatchObject({ versao: 1 });
    expect(linhaDe(nome)).toMatchObject({ nome: 'Custos diretos', versao: 2 });
    expect(await auditoriasDe('linha_dre', alvo.id)).toEqual([
      {
        acao: 'linha_dre.alterar',
        antes: { nome: '(−) Custos (CMV / CSP)', versao: 1 },
        depois: { nome: 'Custos diretos', versao: 2 },
      },
    ]);
  });
});

describe('desativar e ativar a linha', () => {
  it('com categoria ativa → 422 linha_dre_com_categoria_ativa e detalhes.categoriasAtivas', async () => {
    const alvo = await linha('despesas_comerciais');
    const resposta = await agirNaLinha(app, plano.sessao, {
      id: alvo.id,
      acao: 'desativar',
      corpo: { versao: 1 },
    });

    esperarRegra(resposta, 'linha_dre_com_categoria_ativa');
    expect(erroDe(resposta).detalhes).toEqual({ categoriasAtivas: 4 });
    expect(await linha('despesas_comerciais')).toMatchObject({ ativo: true, versao: 1 });
  });

  it('com as categorias todas inativas → 200 (categoria inativa não prende a linha)', async () => {
    const categorias = await categoriasPorCodigo(app, plano.sessao);
    for (const codigo of ['4.03.01', '4.03.02', '4.03.03', '4.03.04']) {
      const { id } = doCodigo(categorias, codigo);
      await agirNaCategoria(app, plano.sessao, { id, acao: 'desativar', corpo: { versao: 1 } });
    }
    const alvo = await linha('despesas_comerciais');

    const resposta = await agirNaLinha(app, plano.sessao, {
      id: alvo.id,
      acao: 'desativar',
      corpo: { versao: 1 },
    });

    expect(linhaDe(resposta)).toMatchObject({ ativo: false, versao: 2 });
  });

  it('ativar a ativa → 409 transicao_invalida (maquina linha_dre); versão velha → 409 estado_alterado', async () => {
    const alvo = await linha('custos');
    const ativar = await agirNaLinha(app, plano.sessao, {
      id: alvo.id,
      acao: 'ativar',
      corpo: { versao: 1 },
    });
    const velha = await agirNaLinha(app, plano.sessao, {
      id: alvo.id,
      acao: 'desativar',
      corpo: { versao: 9 },
    });

    expect(erroDe(ativar)).toMatchObject({
      codigo: 'transicao_invalida',
      detalhes: { maquina: 'linha_dre', acao: 'ativar', de: 'ativa' },
    });
    expect(velha.status).toBe(409);
    expect(erroDe(velha)).toMatchObject({ codigo: 'estado_alterado', detalhes: { versao: 1 } });
  });
});

describe('POST /dre/estrutura/reordenar', () => {
  it('RN-18: troca de duas linhas → 200 com todas por ordem, versões sobem, um registro por linha', async () => {
    const administrativas = await linha('despesas_administrativas');
    const comerciais = await linha('despesas_comerciais');

    const resposta = await reordenar([
      { id: administrativas.id, versao: 1, ordem: 80 },
      { id: comerciais.id, versao: 1, ordem: 70 },
    ]);

    expect(resposta.status).toBe(200);
    const linhas = LinhasResposta.parse(resposta.body).dados;
    expect(linhas).toHaveLength(12);
    expect(linhas.slice(6, 8).map((l) => [l.codigo, l.ordem, l.versao])).toEqual([
      ['despesas_comerciais', 70, 2],
      ['despesas_administrativas', 80, 2],
    ]);
    expect(await auditoriasDe('linha_dre', comerciais.id)).toEqual([
      { acao: 'linha_dre.reordenar', antes: { ordem: 80, versao: 1 }, depois: { ordem: 70, versao: 2 } },
    ]);
    expect(await auditoriasDoPlano(plano.empresa)).toBe(2);
  });

  it('troca da primeira com a segunda (10 ↔ 20) passa pela conferência da ordem final → 200', async () => {
    const primeira = await linha('receita_bruta');
    const segunda = await linha('deducoes');

    const resposta = await reordenar([
      { id: primeira.id, versao: 1, ordem: 20 },
      { id: segunda.id, versao: 1, ordem: 10 },
    ]);

    expect(
      LinhasResposta.parse(resposta.body)
        .dados.slice(0, 2)
        .map((l) => l.codigo),
    ).toEqual(['deducoes', 'receita_bruta']);
  });

  it('colisão com linha fora da lista → 409 linha_dre_ordem_existente, nada muda', async () => {
    const alvo = await linha('custos');
    esperarErro(await reordenar([{ id: alvo.id, versao: 1, ordem: 10 }]), {
      status: 409,
      codigo: 'linha_dre_ordem_existente',
    });
    expect(await linha('custos')).toMatchObject({ ordem: 40, versao: 1 });
  });

  it('id de outra empresa → 422 linha_dre_inexistente (detalhes.id), nada muda nas duas', async () => {
    const outra = await cenarioComPlano(app);
    const daOutra = doCodigo(await linhasPorCodigo(app, outra.sessao), 'custos');
    const minha = await linha('deducoes');

    const resposta = await reordenar([
      { id: minha.id, versao: 1, ordem: 15 },
      { id: daOutra.id, versao: 1, ordem: 25 },
    ]);

    esperarRegra(resposta, 'linha_dre_inexistente');
    expect(erroDe(resposta).detalhes).toEqual({ id: daOutra.id });
    expect(await linha('deducoes')).toMatchObject({ ordem: 20, versao: 1 });
    expect(doCodigo(await linhasPorCodigo(app, outra.sessao), 'custos')).toMatchObject({
      ordem: 40,
      versao: 1,
    });
  });

  it('versão velha → 409 estado_alterado com detalhes { id, versao }', async () => {
    const alvo = await linha('custos');
    await alterar(app, plano.sessao, {
      caminho: `/dre/estrutura/${alvo.id}`,
      corpo: { versao: 1, nome: 'C' },
    });

    const resposta = await reordenar([{ id: alvo.id, versao: 1, ordem: 45 }]);

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'estado_alterado',
      detalhes: { id: alvo.id, versao: 2 },
    });
    expect(await linha('custos')).toMatchObject({ ordem: 40 });
  });

  it('ids ou ordens repetidos e lista vazia → 400 validacao', async () => {
    const a = await linha('custos');
    const b = await linha('deducoes');
    const invalidas = [
      [
        { id: a.id, versao: 1, ordem: 45 },
        { id: a.id, versao: 1, ordem: 46 },
      ],
      [
        { id: a.id, versao: 1, ordem: 45 },
        { id: b.id, versao: 1, ordem: 45 },
      ],
      [],
    ];
    for (const linhas of invalidas) {
      esperarErro(await reordenar(linhas), { status: 400, codigo: 'validacao' });
    }
  });

  it('na mesma ordem → 200 sem mudança (versão e auditoria intactas)', async () => {
    const alvo = await linha('custos');
    const resposta = await reordenar([{ id: alvo.id, versao: 1, ordem: 40 }]);
    expect(resposta.status).toBe(200);
    expect(await linha('custos')).toMatchObject({ ordem: 40, versao: 1 });
    expect(await auditoriasDoPlano(plano.empresa)).toBe(0);
  });

  it('a rota /reordenar não é capturada por /:id (GET :id não existe)', async () => {
    const resposta = await leitura(request(app).get(`${ROTA_ESTRUTURA}/reordenar`), plano.sessao);
    expect(resposta.status).toBe(404);
  });
});
