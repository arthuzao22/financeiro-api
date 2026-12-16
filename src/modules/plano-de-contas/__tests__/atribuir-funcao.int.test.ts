// S3.5 · POST /categorias/:id/atribuir-funcao (D47 b): a função muda de dono sem nunca ficar sem
// categoria; recusas 422 (natureza, sintética, inativa, outra função), mesma função sem gravar e a
// trava de desativar categoria com função. Toda empresa mantém as 11 funções, cada uma uma vez.
import type { Express } from 'express';
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { FUNCOES_DE_CATEGORIA } from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import {
  agirNaCategoria,
  auditoriasDoPlano,
  categoriasPorCodigo,
  doCodigo,
  esperarErro,
  esperarRegra,
} from './apoio-do-plano.js';
import {
  auditoriasDe,
  categoriaDe,
  cenarioComPlano,
  listarCategorias,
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

async function atribuir(alvo: { id: string; versao: number }, funcao: unknown): Promise<Response> {
  return agirNaCategoria(app, plano.sessao, {
    id: alvo.id,
    acao: 'atribuir-funcao',
    corpo: { versao: alvo.versao, funcao },
  });
}

/** Cada uma das 11 funções está em exatamente uma categoria ativa e analítica. */
async function esperarFuncoesIntactas(): Promise<void> {
  const comFuncao = (await listarCategorias(app, plano.sessao)).filter((c) => c.funcao !== null);
  expect(comFuncao.map((c) => c.funcao).sort()).toEqual([...FUNCOES_DE_CATEGORIA].sort());
  expect(comFuncao.every((c) => c.ativo && c.analitica)).toBe(true);
}

describe('D47 (b): a função muda de dono', () => {
  it('RN-18: taxa_provedor de 5.02.05 para 5.02.04; a anterior perde a função e pode ser desativada', async () => {
    const anterior = await cat('5.02.05');
    const alvo = await cat('5.02.04');

    const resposta = await atribuir(alvo, 'taxa_provedor');

    expect(categoriaDe(resposta)).toMatchObject({ funcao: 'taxa_provedor', versao: 2 });
    expect(await cat('5.02.05')).toMatchObject({ funcao: null, versao: 2 });
    expect(await auditoriasDe('categoria', anterior.id)).toEqual([
      {
        acao: 'categoria.retirar_funcao',
        antes: { funcao: 'taxa_provedor', versao: 1 },
        depois: { funcao: null, versao: 2, atribuidaA: alvo.id },
      },
    ]);
    await esperarFuncoesIntactas();
    const desativada = await agirNaCategoria(app, plano.sessao, {
      id: anterior.id,
      acao: 'desativar',
      corpo: { versao: 2 },
    });
    expect(desativada.status).toBe(200);
  });

  it('ida e volta: juros_pagos vai a 5.02.06 e volta a 5.02.01, sempre com uma dona só', async () => {
    const original = await cat('5.02.01');
    const outra = await cat('5.02.06');

    expect((await atribuir(outra, 'juros_pagos')).status).toBe(200);
    const volta = await atribuir({ id: original.id, versao: 2 }, 'juros_pagos');

    expect(categoriaDe(volta)).toMatchObject({ funcao: 'juros_pagos', versao: 3 });
    expect(await cat('5.02.06')).toMatchObject({ funcao: null, versao: 3 });
    await esperarFuncoesIntactas();
  });
});

describe('recusas 422 (nada muda em nenhuma das duas)', () => {
  it('natureza incompatível: juros_pagos em despesa e mútuo intragrupo em financeira', async () => {
    esperarRegra(
      await atribuir(await cat('4.02.01'), 'juros_pagos'),
      'categoria_funcao_natureza_incompativel',
    );
    esperarRegra(
      await atribuir(await cat('5.02.04'), 'emprestimo_intragrupo_concedido'),
      'categoria_funcao_natureza_incompativel',
    );
    await esperarFuncoesIntactas();
    expect(await auditoriasDoPlano(plano.empresa)).toBe(0);
  });

  it('sintética → 422 categoria_funcao_em_sintetica', async () => {
    esperarRegra(await atribuir(await cat('5.02'), 'juros_pagos'), 'categoria_funcao_em_sintetica');
    expect(await cat('5.02.01')).toMatchObject({ funcao: 'juros_pagos', versao: 1 });
  });

  it('inativa → 422 categoria_funcao_exige_ativa', async () => {
    const alvo = await cat('5.02.04');
    await agirNaCategoria(app, plano.sessao, { id: alvo.id, acao: 'desativar', corpo: { versao: 1 } });

    esperarRegra(await atribuir({ id: alvo.id, versao: 2 }, 'juros_pagos'), 'categoria_funcao_exige_ativa');
    expect(await cat('5.02.01')).toMatchObject({ funcao: 'juros_pagos', versao: 1 });
  });

  it('alvo com outra função → 422 categoria_com_outra_funcao', async () => {
    esperarRegra(await atribuir(await cat('5.02.02'), 'juros_pagos'), 'categoria_com_outra_funcao');
    expect(await cat('5.02.02')).toMatchObject({ funcao: 'multa_paga', versao: 1 });
    await esperarFuncoesIntactas();
  });

  it('desativar categoria com função → 422 categoria_funcao_exige_ativa', async () => {
    const alvo = await cat('5.02.01');
    const resposta = await agirNaCategoria(app, plano.sessao, {
      id: alvo.id,
      acao: 'desativar',
      corpo: { versao: 1 },
    });
    esperarRegra(resposta, 'categoria_funcao_exige_ativa');
    expect(await cat('5.02.01')).toMatchObject({ ativo: true, versao: 1 });
  });
});

describe('sem mudança, versão e entrada', () => {
  it('a mesma função que já tem → 200 sem gravar nem auditar', async () => {
    const alvo = await cat('5.02.01');
    const resposta = await atribuir(alvo, 'juros_pagos');
    expect(categoriaDe(resposta)).toMatchObject({ funcao: 'juros_pagos', versao: 1 });
    expect(await auditoriasDoPlano(plano.empresa)).toBe(0);
  });

  it('versão velha → 409 estado_alterado; id inexistente → 404', async () => {
    const alvo = await cat('5.02.04');
    const velha = await atribuir({ id: alvo.id, versao: 7 }, 'juros_pagos');
    const inexistente = await atribuir(
      { id: '0193a2b4-7c1d-7e2f-8a9b-000000000000', versao: 1 },
      'juros_pagos',
    );

    expect(erroDe(velha)).toMatchObject({ codigo: 'estado_alterado', detalhes: { versao: 1 } });
    esperarErro(inexistente, { status: 404, codigo: 'nao_encontrado' });
    await esperarFuncoesIntactas();
  });

  it('funcao null ou fora das 11 → 400 validacao', async () => {
    const alvo = await cat('5.02.04');
    for (const funcao of [null, 'juros_qualquer']) {
      esperarErro(await atribuir(alvo, funcao), { status: 400, codigo: 'validacao' });
    }
  });
});
