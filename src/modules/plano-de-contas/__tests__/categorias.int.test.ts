// S3.5 · /categorias: bordas das escritas e da listagem (regras 422 da conferência, código único
// entre ativas e inativas, PATCH sem mudança, mover, máquina ativa/inativa, trava otimista e a D47
// "natureza × linha da DRE livre e auditada"). O caminho feliz de cada rota está no smoke.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import {
  agirNaCategoria,
  agirNaLinha,
  auditoriasDoPlano,
  categoriaCriada,
  categoriasNoBanco,
  categoriasPorCodigo,
  doCodigo,
  esperarErro,
  esperarRegra,
  linhaSomaCriada,
  linhasPorCodigo,
} from './apoio-do-plano.js';
import {
  alterar,
  auditoriasDe,
  categoriaDe,
  cenarioComPlano,
  leitura,
  listarCategorias,
  postar,
  ROTA_CATEGORIAS,
  type CenarioDoPlano,
} from './cenario-de-plano-de-contas.js';

afterAll(encerrarTudo);

let app: Express;

// App nova por teste: o limite de tentativas de login é por instância.
beforeEach(() => {
  app = novaApp();
});

/** Um plano novo com os índices por código de categorias e linhas. */
async function planoNovo(): Promise<{
  plano: CenarioDoPlano;
  cat: (codigo: string) => Promise<{ id: string; versao: number; paiId: string | null }>;
  linha: (codigo: string) => Promise<{ id: string; versao: number }>;
}> {
  const plano = await cenarioComPlano(app);
  return {
    plano,
    cat: async (codigo) => doCodigo(await categoriasPorCodigo(app, plano.sessao), codigo),
    linha: async (codigo) => doCodigo(await linhasPorCodigo(app, plano.sessao), codigo),
  };
}

const UUID_INEXISTENTE = '0193a2b4-7c1d-7e2f-8a9b-000000000000';

describe('GET /categorias: filtro de situação depois do cálculo de nível e ordem', () => {
  it('?ativo=false mostra a sintética inativa e as filhas em pré-ordem; ?ativo=true as 77 restantes', async () => {
    const { plano, cat } = await planoNovo();
    for (const codigo of ['4.03.01', '4.03.02', '4.03.03', '4.03.04', '4.03']) {
      const alvo = await cat(codigo);
      const resposta = await agirNaCategoria(app, plano.sessao, {
        id: alvo.id,
        acao: 'desativar',
        corpo: { versao: alvo.versao },
      });
      expect(resposta.status).toBe(200);
    }

    const inativas = await listarCategorias(app, plano.sessao, { ativo: 'false' });
    const ativas = await listarCategorias(app, plano.sessao, { ativo: 'true' });

    expect(inativas.map((c) => [c.codigo, c.nivel])).toEqual([
      ['4.03', 2],
      ['4.03.01', 3],
      ['4.03.02', 3],
      ['4.03.03', 3],
      ['4.03.04', 3],
    ]);
    expect(inativas.every((c) => !c.ativo)).toBe(true);
    expect(ativas).toHaveLength(77);
    expect(ativas.some((c) => c.codigo.startsWith('4.03'))).toBe(false);
  });

  it('?ativo=false com só a folha inativa: a filha aparece sem o pai, com o nível da árvore inteira', async () => {
    const { plano, cat } = await planoNovo();
    const folha = await cat('4.02.11');
    await agirNaCategoria(app, plano.sessao, { id: folha.id, acao: 'desativar', corpo: { versao: 1 } });

    const inativas = await listarCategorias(app, plano.sessao, { ativo: 'false' });

    expect(inativas).toHaveLength(1);
    expect(inativas[0]).toMatchObject({ codigo: '4.02.11', nivel: 3, paiId: folha.paiId });
  });

  it('?ativo com valor fora de true|false → 400 validacao', async () => {
    const { plano } = await planoNovo();
    const resposta = await leitura(request(app).get(ROTA_CATEGORIAS).query({ ativo: 'sim' }), plano.sessao);
    esperarErro(resposta, { status: 400, codigo: 'validacao' });
  });
});

describe('POST /categorias: linha da DRE conforme natureza e tipo (regras 9 a 13)', () => {
  it('analítica de despesa sem linha → 422 categoria_sem_linha_dre, nada gravado nem auditado', async () => {
    const { plano, cat } = await planoNovo();
    const pai = await cat('4.02');

    const resposta = await postar(app, plano.sessao, {
      caminho: '/categorias',
      corpo: {
        codigo: '4.02.90',
        nome: 'X',
        paiId: pai.id,
        natureza: 'despesa',
        analitica: true,
        linhaDreId: null,
      },
    });

    esperarRegra(resposta, 'categoria_sem_linha_dre');
    expect(await categoriasNoBanco(plano.empresa)).toBe(82);
    expect(await auditoriasDoPlano(plano.empresa)).toBe(0);
  });

  it('analítica patrimonial sem linha → 201 (fora da DRE)', async () => {
    const { plano, cat } = await planoNovo();
    const pai = await cat('7.01');

    const criada = await categoriaCriada(app, plano.sessao, {
      codigo: '7.01.03',
      nome: 'Resgates',
      paiId: pai.id,
      natureza: 'patrimonial',
      analitica: true,
      linhaDreId: null,
    });

    expect(criada).toMatchObject({ nivel: 3, natureza: 'patrimonial', linhaDreId: null, ativo: true });
  });

  it('patrimonial analítica com linha e sintética de despesa com linha → 422 categoria_linha_dre_proibida', async () => {
    const { plano, cat, linha } = await planoNovo();
    const administrativas = await linha('despesas_administrativas');
    const base = { nome: 'X', analitica: true, linhaDreId: administrativas.id };
    const patrimonial = {
      ...base,
      codigo: '7.01.09',
      paiId: (await cat('7.01')).id,
      natureza: 'patrimonial',
    };
    const sintetica = {
      ...base,
      codigo: '4.09',
      paiId: (await cat('4')).id,
      natureza: 'despesa',
      analitica: false,
    };

    for (const corpo of [patrimonial, sintetica]) {
      esperarRegra(
        await postar(app, plano.sessao, { caminho: '/categorias', corpo }),
        'categoria_linha_dre_proibida',
      );
    }
    expect(await categoriasNoBanco(plano.empresa)).toBe(82);
  });

  it('linha subtotal → 422 linha_dre_nao_soma', async () => {
    const { plano, cat, linha } = await planoNovo();
    const corpo = {
      codigo: '4.02.90',
      nome: 'X',
      paiId: (await cat('4.02')).id,
      natureza: 'despesa',
      analitica: true,
      linhaDreId: (await linha('lucro_bruto')).id,
    };
    esperarRegra(await postar(app, plano.sessao, { caminho: '/categorias', corpo }), 'linha_dre_nao_soma');
  });

  it('linha inativa → 422 linha_dre_inativa', async () => {
    const { plano, cat } = await planoNovo();
    const nova = await linhaSomaCriada(app, plano.sessao, { codigo: 'extra', ordem: 85 });
    await agirNaLinha(app, plano.sessao, { id: nova.id, acao: 'desativar', corpo: { versao: 1 } });
    const corpo = {
      codigo: '4.02.90',
      nome: 'X',
      paiId: (await cat('4.02')).id,
      natureza: 'despesa',
      analitica: true,
      linhaDreId: nova.id,
    };
    esperarRegra(await postar(app, plano.sessao, { caminho: '/categorias', corpo }), 'linha_dre_inativa');
  });

  it('linha de outra empresa → 422 linha_dre_inexistente, sem vazar nada da outra', async () => {
    const { plano, cat } = await planoNovo();
    const outra = await cenarioComPlano(app);
    const linhaDaOutra = doCodigo(await linhasPorCodigo(app, outra.sessao), 'despesas_administrativas');
    const corpo = {
      codigo: '4.02.90',
      nome: 'X',
      paiId: (await cat('4.02')).id,
      natureza: 'despesa',
      analitica: true,
      linhaDreId: linhaDaOutra.id,
    };

    const resposta = await postar(app, plano.sessao, { caminho: '/categorias', corpo });

    esperarRegra(resposta, 'linha_dre_inexistente');
    expect(erroDe(resposta).detalhes).toEqual({});
    expect(await categoriasNoBanco(plano.empresa)).toBe(82);
  });
});

describe('POST /categorias: pai (regras 1 a 3 e 7)', () => {
  async function criarSob(
    plano: CenarioDoPlano,
    corpo: { paiId: string; natureza?: string },
  ): Promise<request.Response> {
    const linhas = await linhasPorCodigo(app, plano.sessao);
    const completo = {
      codigo: '9.99',
      nome: 'X',
      natureza: 'despesa',
      analitica: true,
      linhaDreId: doCodigo(linhas, 'despesas_administrativas').id,
      ...corpo,
    };
    return postar(app, plano.sessao, { caminho: '/categorias', corpo: completo });
  }

  it('pai analítico → 422 categoria_pai_analitica', async () => {
    const { plano, cat } = await planoNovo();
    esperarRegra(await criarSob(plano, { paiId: (await cat('4.02.01')).id }), 'categoria_pai_analitica');
  });

  it('pai de outra natureza → 422 categoria_natureza_diferente_do_pai', async () => {
    const { plano, cat } = await planoNovo();
    esperarRegra(
      await criarSob(plano, { paiId: (await cat('1')).id }),
      'categoria_natureza_diferente_do_pai',
    );
  });

  it('pai inativo → 422 categoria_pai_inativo', async () => {
    const { plano, cat } = await planoNovo();
    const sintetica = await categoriaCriada(app, plano.sessao, {
      codigo: '4.09',
      nome: 'Sintética',
      paiId: (await cat('4')).id,
      natureza: 'despesa',
      analitica: false,
      linhaDreId: null,
    });
    await agirNaCategoria(app, plano.sessao, { id: sintetica.id, acao: 'desativar', corpo: { versao: 1 } });
    esperarRegra(await criarSob(plano, { paiId: sintetica.id }), 'categoria_pai_inativo');
  });

  it('pai inexistente e pai de outra empresa → 422 categoria_pai_inexistente, sem gravar', async () => {
    const { plano } = await planoNovo();
    const outra = await cenarioComPlano(app);
    const paiDaOutra = doCodigo(await categoriasPorCodigo(app, outra.sessao), '4.02');

    for (const paiId of [UUID_INEXISTENTE, paiDaOutra.id]) {
      const resposta = await criarSob(plano, { paiId });
      esperarRegra(resposta, 'categoria_pai_inexistente');
      expect(erroDe(resposta).detalhes).toEqual({});
    }
    expect(await categoriasNoBanco(plano.empresa)).toBe(82);
    expect(await categoriasNoBanco(outra.empresa)).toBe(82);
  });
});

describe('código único na empresa (ativas e inativas)', () => {
  it('código repetido de ativa e de inativa → 409 categoria_codigo_existente', async () => {
    const { plano, cat, linha } = await planoNovo();
    const inativa = await cat('4.02.11');
    await agirNaCategoria(app, plano.sessao, { id: inativa.id, acao: 'desativar', corpo: { versao: 1 } });
    const base = {
      nome: 'X',
      paiId: (await cat('4.02')).id,
      natureza: 'despesa',
      analitica: true,
      linhaDreId: (await linha('despesas_administrativas')).id,
    };

    for (const codigo of ['4.02.01', '4.02.11']) {
      const resposta = await postar(app, plano.sessao, {
        caminho: '/categorias',
        corpo: { ...base, codigo },
      });
      esperarErro(resposta, { status: 409, codigo: 'categoria_codigo_existente' });
    }
    expect(await categoriasNoBanco(plano.empresa)).toBe(82);
  });

  it('PATCH para o código de outra categoria → 409 categoria_codigo_existente, versão mantida', async () => {
    const { plano, cat } = await planoNovo();
    const alvo = await cat('4.02.11');

    const resposta = await alterar(app, plano.sessao, {
      caminho: `/categorias/${alvo.id}`,
      corpo: { versao: 1, codigo: '4.02.01' },
    });

    esperarErro(resposta, { status: 409, codigo: 'categoria_codigo_existente' });
    expect(await cat('4.02.11')).toMatchObject({ versao: 1 });
  });
});

describe('PATCH /categorias/:id', () => {
  it('RN-18: sem mudança real → 200 com a mesma versão, sem auditoria', async () => {
    const { plano, cat } = await planoNovo();
    const alvo = await cat('4.02.01');

    const resposta = await alterar(app, plano.sessao, {
      caminho: `/categorias/${alvo.id}`,
      corpo: { versao: 1, nome: 'Aluguel e condomínio', natureza: 'despesa', analitica: true },
    });

    expect(resposta.status).toBe(200);
    expect(categoriaDe(resposta)).toMatchObject({ versao: 1 });
    expect(await auditoriasDe('categoria', alvo.id)).toEqual([]);
  });

  it('natureza ou analítica em categoria com filhas → 422 categoria_com_filhas', async () => {
    const { plano, cat } = await planoNovo();
    const raiz = await cat('1');
    const sintetica = await cat('4.02');

    const natureza = await alterar(app, plano.sessao, {
      caminho: `/categorias/${raiz.id}`,
      corpo: { versao: 1, natureza: 'despesa' },
    });
    const analitica = await alterar(app, plano.sessao, {
      caminho: `/categorias/${sintetica.id}`,
      corpo: { versao: 1, analitica: true },
    });

    esperarRegra(natureza, 'categoria_com_filhas');
    esperarRegra(analitica, 'categoria_com_filhas');
    expect(await auditoriasDoPlano(plano.empresa)).toBe(0);
  });

  it('virar sintética sem tirar a linha → 422 categoria_linha_dre_proibida; com linhaDreId null → 200', async () => {
    const { plano, cat } = await planoNovo();
    const alvo = await cat('4.02.11');
    const caminho = `/categorias/${alvo.id}`;

    esperarRegra(
      await alterar(app, plano.sessao, { caminho, corpo: { versao: 1, analitica: false } }),
      'categoria_linha_dre_proibida',
    );
    const resposta = await alterar(app, plano.sessao, {
      caminho,
      corpo: { versao: 1, analitica: false, linhaDreId: null },
    });

    expect(categoriaDe(resposta)).toMatchObject({
      analitica: false,
      linhaDreId: null,
      versao: 2,
      acoesPermitidas: ['alterar', 'mover', 'desativar'],
    });
  });

  it('natureza diferente da do pai → 422 categoria_natureza_diferente_do_pai', async () => {
    const { plano, cat } = await planoNovo();
    const alvo = await cat('4.02.11');
    const resposta = await alterar(app, plano.sessao, {
      caminho: `/categorias/${alvo.id}`,
      corpo: { versao: 1, natureza: 'receita' },
    });
    esperarRegra(resposta, 'categoria_natureza_diferente_do_pai');
  });

  it('versão velha → 409 estado_alterado (detalhes.versao atual); id inexistente → 404', async () => {
    const { plano, cat } = await planoNovo();
    const alvo = await cat('4.02.11');
    const caminho = `/categorias/${alvo.id}`;
    await alterar(app, plano.sessao, { caminho, corpo: { versao: 1, nome: 'Segunda' } });

    const velha = await alterar(app, plano.sessao, { caminho, corpo: { versao: 1, nome: 'Terceira' } });
    const inexistente = await alterar(app, plano.sessao, {
      caminho: `/categorias/${UUID_INEXISTENTE}`,
      corpo: { versao: 1, nome: 'X' },
    });

    expect(velha.status).toBe(409);
    expect(erroDe(velha)).toMatchObject({ codigo: 'estado_alterado', detalhes: { versao: 2 } });
    esperarErro(inexistente, { status: 404, codigo: 'nao_encontrado' });
    expect(await cat('4.02.11')).toMatchObject({ versao: 2 });
  });
});

describe('D47 (a): natureza × linha da DRE livre e auditada', () => {
  it('RN-18: despesa levada para a linha de receita → 200, auditoria com o par natureza e linhaDreId', async () => {
    const { plano, cat, linha } = await planoNovo();
    const alvo = await cat('4.02.11');
    const administrativas = await linha('despesas_administrativas');
    const receita = await linha('receita_bruta');

    const resposta = await alterar(app, plano.sessao, {
      caminho: `/categorias/${alvo.id}`,
      corpo: { versao: 1, linhaDreId: receita.id },
    });

    expect(categoriaDe(resposta)).toMatchObject({ natureza: 'despesa', linhaDreId: receita.id, versao: 2 });
    expect(await auditoriasDe('categoria', alvo.id)).toEqual([
      {
        acao: 'categoria.alterar',
        antes: { natureza: 'despesa', linhaDreId: administrativas.id, versao: 1 },
        depois: { natureza: 'despesa', linhaDreId: receita.id, versao: 2 },
      },
    ]);
  });

  it('RN-18: criar despesa já na linha de receita → 201 e categoria.criar com o retrato completo', async () => {
    const { plano, cat, linha } = await planoNovo();
    const pai = await cat('4.02');
    const receita = await linha('receita_bruta');
    const corpo = {
      codigo: '4.02.90',
      nome: 'Despesa na receita',
      paiId: pai.id,
      natureza: 'despesa',
      analitica: true,
      linhaDreId: receita.id,
    };

    const criada = await categoriaCriada(app, plano.sessao, corpo);

    expect(await auditoriasDe('categoria', criada.id)).toEqual([
      {
        acao: 'categoria.criar',
        antes: null,
        depois: { ...corpo, funcao: null, ativo: true, versao: 1 },
      },
    ]);
  });

  it('RN-18: só o nome muda → auditoria só com nome e versao (sem o par)', async () => {
    const { plano, cat } = await planoNovo();
    const alvo = await cat('4.02.11');
    await alterar(app, plano.sessao, {
      caminho: `/categorias/${alvo.id}`,
      corpo: { versao: 1, nome: 'Outras' },
    });

    expect(await auditoriasDe('categoria', alvo.id)).toEqual([
      {
        acao: 'categoria.alterar',
        antes: { nome: 'Outras despesas administrativas', versao: 1 },
        depois: { nome: 'Outras', versao: 2 },
      },
    ]);
  });
});

describe('POST /categorias/:id/mover', () => {
  it('para a raiz (paiId null) → 200 com nível 1', async () => {
    const { plano, cat } = await planoNovo();
    const alvo = await cat('4.02.11');
    const resposta = await agirNaCategoria(app, plano.sessao, {
      id: alvo.id,
      acao: 'mover',
      corpo: { versao: 1, paiId: null },
    });
    expect(categoriaDe(resposta)).toMatchObject({ paiId: null, nivel: 1, versao: 2 });
  });

  it('para dentro da própria subárvore e para si mesma → 422 categoria_ciclo', async () => {
    const { plano, cat } = await planoNovo();
    const raiz = await cat('4');
    const neta = await cat('4.02');

    for (const paiId of [neta.id, raiz.id]) {
      const resposta = await agirNaCategoria(app, plano.sessao, {
        id: raiz.id,
        acao: 'mover',
        corpo: { versao: 1, paiId },
      });
      esperarRegra(resposta, 'categoria_ciclo');
    }
    expect(await cat('4')).toMatchObject({ paiId: null, versao: 1 });
  });

  it('para pai de outra natureza → 422; para pai analítico → 422; pai de outra empresa → 422 inexistente', async () => {
    const { plano, cat } = await planoNovo();
    const alvo = await cat('4.02.11');
    const outra = await cenarioComPlano(app);
    const casos: [string, string][] = [
      [(await cat('1')).id, 'categoria_natureza_diferente_do_pai'],
      [(await cat('4.02.01')).id, 'categoria_pai_analitica'],
      [doCodigo(await categoriasPorCodigo(app, outra.sessao), '4.03').id, 'categoria_pai_inexistente'],
    ];

    for (const [paiId, codigo] of casos) {
      const resposta = await agirNaCategoria(app, plano.sessao, {
        id: alvo.id,
        acao: 'mover',
        corpo: { versao: 1, paiId },
      });
      esperarRegra(resposta, codigo);
    }
    expect(await auditoriasDoPlano(plano.empresa)).toBe(0);
  });

  it('para o pai atual → 200 sem mudança (mesma versão, sem auditoria)', async () => {
    const { plano, cat } = await planoNovo();
    const alvo = await cat('4.02.11');
    const resposta = await agirNaCategoria(app, plano.sessao, {
      id: alvo.id,
      acao: 'mover',
      corpo: { versao: 1, paiId: alvo.paiId },
    });
    expect(categoriaDe(resposta)).toMatchObject({ versao: 1 });
    expect(await auditoriasDoPlano(plano.empresa)).toBe(0);
  });
});

describe('desativar e ativar', () => {
  it('desativar sintética com filha ativa → 422 categoria_com_filha_ativa', async () => {
    const { plano, cat } = await planoNovo();
    const alvo = await cat('4.02');
    const resposta = await agirNaCategoria(app, plano.sessao, {
      id: alvo.id,
      acao: 'desativar',
      corpo: { versao: 1 },
    });
    esperarRegra(resposta, 'categoria_com_filha_ativa');
    expect(await cat('4.02')).toMatchObject({ ativo: true, versao: 1 });
  });

  it('ativar filha com o pai inativo → 422 categoria_pai_inativo', async () => {
    const { plano, cat } = await planoNovo();
    for (const codigo of ['4.03.01', '4.03.02', '4.03.03', '4.03.04', '4.03']) {
      const alvo = await cat(codigo);
      await agirNaCategoria(app, plano.sessao, {
        id: alvo.id,
        acao: 'desativar',
        corpo: { versao: alvo.versao },
      });
    }
    const filha = await cat('4.03.01');

    const resposta = await agirNaCategoria(app, plano.sessao, {
      id: filha.id,
      acao: 'ativar',
      corpo: { versao: filha.versao },
    });

    esperarRegra(resposta, 'categoria_pai_inativo');
    expect(await cat('4.03.01')).toMatchObject({ ativo: false });
  });

  it('ativar a ativa e desativar a inativa → 409 transicao_invalida (maquina categoria), sem auditoria', async () => {
    const { plano, cat } = await planoNovo();
    const ativa = await cat('4.02.01');
    const inativa = await cat('4.02.11');
    await agirNaCategoria(app, plano.sessao, { id: inativa.id, acao: 'desativar', corpo: { versao: 1 } });

    const ativar = await agirNaCategoria(app, plano.sessao, {
      id: ativa.id,
      acao: 'ativar',
      corpo: { versao: 1 },
    });
    const desativar = await agirNaCategoria(app, plano.sessao, {
      id: inativa.id,
      acao: 'desativar',
      corpo: { versao: 2 },
    });

    expect(ativar.status).toBe(409);
    expect(erroDe(ativar)).toMatchObject({
      codigo: 'transicao_invalida',
      detalhes: { maquina: 'categoria', acao: 'ativar', de: 'ativa' },
    });
    expect(erroDe(desativar)).toMatchObject({
      codigo: 'transicao_invalida',
      detalhes: { maquina: 'categoria', acao: 'desativar', de: 'inativa' },
    });
    expect(await auditoriasDoPlano(plano.empresa)).toBe(1);
  });

  it('desativar com versão velha → 409 estado_alterado, continua ativa', async () => {
    const { plano, cat } = await planoNovo();
    const alvo = await cat('4.02.11');
    await alterar(app, plano.sessao, {
      caminho: `/categorias/${alvo.id}`,
      corpo: { versao: 1, nome: 'Nova' },
    });

    const resposta = await agirNaCategoria(app, plano.sessao, {
      id: alvo.id,
      acao: 'desativar',
      corpo: { versao: 1 },
    });

    esperarErro(resposta, { status: 409, codigo: 'estado_alterado' });
    expect(await cat('4.02.11')).toMatchObject({ ativo: true, versao: 2 });
  });

  it('ativar com a linha da DRE inativa → 422 linha_dre_inativa', async () => {
    const { plano, cat } = await planoNovo();
    const nova = await linhaSomaCriada(app, plano.sessao, { codigo: 'extra', ordem: 85 });
    const categoria = await categoriaCriada(app, plano.sessao, {
      codigo: '4.02.90',
      nome: 'Na linha extra',
      paiId: (await cat('4.02')).id,
      natureza: 'despesa',
      analitica: true,
      linhaDreId: nova.id,
    });
    await agirNaCategoria(app, plano.sessao, { id: categoria.id, acao: 'desativar', corpo: { versao: 1 } });
    expect(
      (await agirNaLinha(app, plano.sessao, { id: nova.id, acao: 'desativar', corpo: { versao: 1 } })).status,
    ).toBe(200);

    const resposta = await agirNaCategoria(app, plano.sessao, {
      id: categoria.id,
      acao: 'ativar',
      corpo: { versao: 2 },
    });

    esperarRegra(resposta, 'linha_dre_inativa');
  });
});
