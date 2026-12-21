// S3.7 · /centros-custo: listagem (pré-ordem, nível, filtro), as regras da árvore (D43 c, D49 b),
// código único entre ativos e inativos (D49 c), versão e transições (D49 e) e a auditoria (RN-18).
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { cenario, type CenarioDeEquipe } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  agirNoCentro,
  alterarCentro,
  auditoriasDoCentro,
  auditoriasDosCentros,
  centroCriado,
  centroDe,
  centroDoCodigo,
  centrosNoBanco,
  esperarErro,
  esperarRegra,
  inserirCadeia,
  inserirCentro,
  leitura,
  listarCentros,
  postarCentro,
  ROTA_CENTROS,
  type Centro,
} from './cenario-de-centros-de-custo.js';

afterAll(encerrarTudo);

let app: Express;
let c: CenarioDeEquipe;

// App nova por teste: o limite de tentativas de login é por instância.
beforeEach(async () => {
  app = novaApp();
  c = await cenario(app, { nomeDaEmpresa: 'Centros' });
});

const ID_QUALQUER = '019b0000-0000-7000-8000-00000000dead';

async function criar(codigo: string, paiId: string | null = null): Promise<Centro> {
  return centroCriado(app, c.sessao, { codigo, paiId });
}

function resumo(centros: readonly Centro[]): string[] {
  return centros.map((centro) => `${centro.codigo}:${String(centro.nivel)}:${centro.ativo ? 'a' : 'i'}`);
}

describe('GET /centros-custo', () => {
  it('empresa sem centros → 200 []', async () => {
    expect(await listarCentros(app, c.sessao)).toEqual([]);
  });

  it('pré-ordem por código (COLLATE "C"), nível calculado antes do filtro ?ativo', async () => {
    const adm = await criar('ADM');
    const rh = await criar('ADM.RH', adm.id);
    const folha = await criar('ADM.RH.1', rh.id);
    await criar('ADM.AA', adm.id);
    const com = await criar('COM');
    await criar('1', null);
    await agirNoCentro(app, c.sessao, { id: folha.id, acao: 'desativar', corpo: { versao: 1 } });
    await agirNoCentro(app, c.sessao, { id: com.id, acao: 'desativar', corpo: { versao: 1 } });

    expect(resumo(await listarCentros(app, c.sessao))).toEqual([
      '1:1:a',
      'ADM:1:a',
      'ADM.AA:2:a',
      'ADM.RH:2:a',
      'ADM.RH.1:3:i',
      'COM:1:i',
    ]);
    expect(resumo(await listarCentros(app, c.sessao, { ativo: 'false' }))).toEqual([
      'ADM.RH.1:3:i',
      'COM:1:i',
    ]);
    expect(resumo(await listarCentros(app, c.sessao, { ativo: 'true' }))).toEqual([
      '1:1:a',
      'ADM:1:a',
      'ADM.AA:2:a',
      'ADM.RH:2:a',
    ]);
  });

  it('?ativo inválido ou parâmetro desconhecido → 400 validacao', async () => {
    for (const query of [{ ativo: 'sim' }, { pagina: '1' }]) {
      const resposta = await leitura(request(app).get(ROTA_CENTROS).query(query), c.sessao);
      esperarErro(resposta, { status: 400, codigo: 'validacao' });
    }
  });
});

describe('POST /centros-custo', () => {
  it('raiz e filho nascem ativos na versão 1; auditoria centro_custo.criar com o centro inteiro', async () => {
    const raiz = await criar('OPS');
    const filho = await criar('OPS.1', raiz.id);

    expect(raiz).toMatchObject({ paiId: null, nivel: 1, ativo: true, versao: 1 });
    expect(filho).toMatchObject({ paiId: raiz.id, nivel: 2, ativo: true, versao: 1 });
    expect(await auditoriasDoCentro(filho.id)).toEqual([
      {
        acao: 'centro_custo.criar',
        antes: null,
        depois: { codigo: 'OPS.1', nome: 'Centro OPS.1', paiId: raiz.id, ativo: true, versao: 1 },
      },
    ]);
  });

  it('pai inexistente, pai de outra empresa e pai inativo → 422, nada gravado', async () => {
    const outra = await cenario(app, { nomeDaEmpresa: 'Outra' });
    const deOutra = await inserirCentro(outra.empresa, { codigo: 'B' });
    const inativo = await criar('INA');
    await agirNoCentro(app, c.sessao, { id: inativo.id, acao: 'desativar', corpo: { versao: 1 } });
    const corpo = (paiId: string): object => ({ codigo: 'NOVO', nome: 'Novo', paiId });

    esperarRegra(await postarCentro(app, c.sessao, corpo(ID_QUALQUER)), 'centro_custo_pai_inexistente');
    esperarRegra(await postarCentro(app, c.sessao, corpo(deOutra)), 'centro_custo_pai_inexistente');
    esperarRegra(await postarCentro(app, c.sessao, corpo(inativo.id)), 'centro_custo_pai_inativo');
    expect(await centrosNoBanco(c.empresa)).toBe(1);
    expect(await centrosNoBanco(outra.empresa)).toBe(1);
  });

  it('código repetido (de centro ativo ou inativo) → 409; diferença de maiúscula não é repetição', async () => {
    await criar('X');
    const inativo = await criar('Y');
    await agirNoCentro(app, c.sessao, { id: inativo.id, acao: 'desativar', corpo: { versao: 1 } });

    for (const codigo of ['X', 'Y']) {
      const resposta = await postarCentro(app, c.sessao, { codigo, nome: 'Dup', paiId: null });
      esperarErro(resposta, { status: 409, codigo: 'centro_custo_codigo_existente' });
    }
    expect((await criar('x')).codigo).toBe('x');
    expect(await centrosNoBanco(c.empresa)).toBe(3);
  });

  it('o mesmo código em outra empresa é permitido', async () => {
    const outra = await cenario(app, { nomeDaEmpresa: 'Outra' });
    await inserirCentro(outra.empresa, { codigo: 'ADM' });
    expect((await criar('ADM')).codigo).toBe('ADM');
  });

  it('D49 b: filho no nível 99 passa e no nível 100 → 422 centro_custo_profundidade_excedida (não 500)', async () => {
    const cadeia = await inserirCadeia(c.empresa, 98);

    const nivel99 = await criar('n99', cadeia.at(-1) ?? null);
    const nivel100 = await postarCentro(app, c.sessao, { codigo: 'n100', nome: 'Fundo', paiId: nivel99.id });

    expect(nivel99.nivel).toBe(99);
    esperarRegra(nivel100, 'centro_custo_profundidade_excedida');
    expect(await centrosNoBanco(c.empresa)).toBe(99);
  }, 30_000);
});

describe('PATCH /centros-custo/:id', () => {
  it('altera código e nome; audita só os campos mudados e a versão', async () => {
    const centro = await criar('OPS');

    const resposta = await alterarCentro(app, c.sessao, {
      id: centro.id,
      corpo: { versao: 1, codigo: 'OPR', nome: 'Operação' },
    });

    expect(resposta.status).toBe(200);
    expect(centroDe(resposta)).toMatchObject({ codigo: 'OPR', nome: 'Operação', versao: 2, nivel: 1 });
    expect((await auditoriasDoCentro(centro.id)).at(-1)).toEqual({
      acao: 'centro_custo.alterar',
      antes: { codigo: 'OPS', nome: 'Centro OPS', versao: 1 },
      depois: { codigo: 'OPR', nome: 'Operação', versao: 2 },
    });
  });

  it('sem mudança real → 200 com a mesma versão, sem auditoria', async () => {
    const centro = await criar('OPS');

    const resposta = await alterarCentro(app, c.sessao, {
      id: centro.id,
      corpo: { versao: 1, codigo: 'OPS', nome: 'Centro OPS' },
    });

    expect(resposta.status).toBe(200);
    expect(centroDe(resposta)).toEqual(centro);
    expect(await auditoriasDosCentros(c.empresa)).toBe(1);
  });

  it('código de outro centro (inclusive inativo) → 409 centro_custo_codigo_existente', async () => {
    const inativo = await criar('VELHO');
    await agirNoCentro(app, c.sessao, { id: inativo.id, acao: 'desativar', corpo: { versao: 1 } });
    const centro = await criar('NOVO');

    const resposta = await alterarCentro(app, c.sessao, {
      id: centro.id,
      corpo: { versao: 1, codigo: 'VELHO' },
    });

    esperarErro(resposta, { status: 409, codigo: 'centro_custo_codigo_existente' });
    expect(await centroDoCodigo(app, c.sessao, 'NOVO')).toMatchObject({ versao: 1 });
  });

  it('PATCH vazio, paiId ou ativo no corpo → 400 validacao, sem efeito', async () => {
    const centro = await criar('OPS');

    for (const corpo of [{ versao: 1 }, { versao: 1, paiId: null }, { versao: 1, nome: 'X', ativo: false }]) {
      esperarErro(await alterarCentro(app, c.sessao, { id: centro.id, corpo }), {
        status: 400,
        codigo: 'validacao',
      });
    }
    expect(await auditoriasDosCentros(c.empresa)).toBe(1);
  });

  it('versão velha → 409 estado_alterado com a versão atual nos detalhes', async () => {
    const centro = await criar('OPS');
    await alterarCentro(app, c.sessao, { id: centro.id, corpo: { versao: 1, nome: 'Um' } });

    const resposta = await alterarCentro(app, c.sessao, {
      id: centro.id,
      corpo: { versao: 1, nome: 'Dois' },
    });

    esperarErro(resposta, { status: 409, codigo: 'estado_alterado' });
    expect(resposta.body).toMatchObject({ erro: { detalhes: { versao: 2 } } });
    expect(await centroDoCodigo(app, c.sessao, 'OPS')).toMatchObject({ nome: 'Um', versao: 2 });
  });

  it('id inexistente → 404 nao_encontrado; id malformado → 400', async () => {
    esperarErro(await alterarCentro(app, c.sessao, { id: ID_QUALQUER, corpo: { versao: 1, nome: 'X' } }), {
      status: 404,
      codigo: 'nao_encontrado',
    });
    esperarErro(await alterarCentro(app, c.sessao, { id: 'abc', corpo: { versao: 1, nome: 'X' } }), {
      status: 400,
      codigo: 'validacao',
    });
  });
});

describe('POST /centros-custo/:id/mover', () => {
  it('leva para outro pai (nível recalculado), volta para a raiz e audita { paiId, versao }', async () => {
    const a = await criar('A');
    const b = await criar('B');
    const b1 = await criar('B.1', b.id);

    const movido = await agirNoCentro(app, c.sessao, {
      id: b.id,
      acao: 'mover',
      corpo: { versao: 1, paiId: a.id },
    });
    expect(centroDe(movido)).toMatchObject({ paiId: a.id, nivel: 2, versao: 2 });
    expect(await centroDoCodigo(app, c.sessao, 'B.1')).toMatchObject({ id: b1.id, nivel: 3, versao: 1 });

    const raiz = await agirNoCentro(app, c.sessao, {
      id: b.id,
      acao: 'mover',
      corpo: { versao: 2, paiId: null },
    });
    expect(centroDe(raiz)).toMatchObject({ paiId: null, nivel: 1, versao: 3 });
    expect((await auditoriasDoCentro(b.id)).slice(1)).toEqual([
      { acao: 'centro_custo.mover', antes: { paiId: null, versao: 1 }, depois: { paiId: a.id, versao: 2 } },
      { acao: 'centro_custo.mover', antes: { paiId: a.id, versao: 2 }, depois: { paiId: null, versao: 3 } },
    ]);
  });

  it('para o mesmo pai → 200 sem subir a versão e sem auditoria', async () => {
    const a = await criar('A');
    const a1 = await criar('A.1', a.id);

    const resposta = await agirNoCentro(app, c.sessao, {
      id: a1.id,
      acao: 'mover',
      corpo: { versao: 1, paiId: a.id },
    });

    expect(centroDe(resposta)).toEqual(a1);
    expect(await auditoriasDosCentros(c.empresa)).toBe(2);
  });

  it('ciclo (pai = si, pai = neto), pai inativo e pai inexistente → 422, sem efeito', async () => {
    const a = await criar('A');
    const a1 = await criar('A.1', a.id);
    const a11 = await criar('A.1.1', a1.id);
    const inativo = await criar('Z');
    await agirNoCentro(app, c.sessao, { id: inativo.id, acao: 'desativar', corpo: { versao: 1 } });
    const mover = async (paiId: string): ReturnType<typeof agirNoCentro> =>
      agirNoCentro(app, c.sessao, { id: a.id, acao: 'mover', corpo: { versao: 1, paiId } });

    esperarRegra(await mover(a.id), 'centro_custo_ciclo');
    esperarRegra(await mover(a11.id), 'centro_custo_ciclo');
    esperarRegra(await mover(inativo.id), 'centro_custo_pai_inativo');
    esperarRegra(await mover(ID_QUALQUER), 'centro_custo_pai_inexistente');
    expect(await centroDoCodigo(app, c.sessao, 'A')).toMatchObject({ paiId: null, versao: 1 });
    expect(await auditoriasDosCentros(c.empresa)).toBe(5);
  });

  it('subárvore que passaria do nível 99 → 422 centro_custo_profundidade_excedida', async () => {
    const cadeia = await inserirCadeia(c.empresa, 97);
    const s = await criar('S');
    const s1 = await criar('S.1', s.id);
    await criar('S.1.1', s1.id);

    const passa = await agirNoCentro(app, c.sessao, {
      id: s.id,
      acao: 'mover',
      corpo: { versao: 1, paiId: cadeia.at(-2) },
    });
    const recusa = await agirNoCentro(app, c.sessao, {
      id: s.id,
      acao: 'mover',
      corpo: { versao: 2, paiId: cadeia.at(-1) },
    });

    expect(centroDe(passa).nivel).toBe(97);
    esperarRegra(recusa, 'centro_custo_profundidade_excedida');
  }, 30_000);

  it('corpo com campo a mais ou sem paiId → 400', async () => {
    const a = await criar('A');
    for (const corpo of [{ versao: 1 }, { versao: 1, paiId: null, codigo: 'B' }]) {
      esperarErro(await agirNoCentro(app, c.sessao, { id: a.id, acao: 'mover', corpo }), {
        status: 400,
        codigo: 'validacao',
      });
    }
  });
});

describe('desativar e ativar (D43 c)', () => {
  it('desativa a folha, depois o pai; audita { ativo, versao } e devolve acoesPermitidas de inativo', async () => {
    const pai = await criar('P');
    const filho = await criar('P.1', pai.id);

    esperarRegra(
      await agirNoCentro(app, c.sessao, { id: pai.id, acao: 'desativar', corpo: { versao: 1 } }),
      'centro_custo_com_filho_ativo',
    );
    await agirNoCentro(app, c.sessao, { id: filho.id, acao: 'desativar', corpo: { versao: 1 } });
    const resposta = await agirNoCentro(app, c.sessao, {
      id: pai.id,
      acao: 'desativar',
      corpo: { versao: 1 },
    });

    expect(centroDe(resposta)).toMatchObject({
      ativo: false,
      versao: 2,
      acoesPermitidas: ['alterar', 'mover', 'ativar'],
    });
    expect((await auditoriasDoCentro(pai.id)).at(-1)).toEqual({
      acao: 'centro_custo.desativar',
      antes: { ativo: true, versao: 1 },
      depois: { ativo: false, versao: 2 },
    });
  });

  it('com dois filhos ativos → 422 com detalhes.filhosAtivos = 2', async () => {
    const pai = await criar('P');
    await criar('P.1', pai.id);
    await criar('P.2', pai.id);

    const resposta = await agirNoCentro(app, c.sessao, {
      id: pai.id,
      acao: 'desativar',
      corpo: { versao: 1 },
    });

    esperarRegra(resposta, 'centro_custo_com_filho_ativo');
    expect(resposta.body).toMatchObject({ erro: { detalhes: { filhosAtivos: 2 } } });
  });

  it('ativar filho com pai inativo → 422 centro_custo_pai_inativo; ativando o pai antes, passa', async () => {
    const pai = await criar('P');
    const filho = await criar('P.1', pai.id);
    await agirNoCentro(app, c.sessao, { id: filho.id, acao: 'desativar', corpo: { versao: 1 } });
    await agirNoCentro(app, c.sessao, { id: pai.id, acao: 'desativar', corpo: { versao: 1 } });

    esperarRegra(
      await agirNoCentro(app, c.sessao, { id: filho.id, acao: 'ativar', corpo: { versao: 2 } }),
      'centro_custo_pai_inativo',
    );
    await agirNoCentro(app, c.sessao, { id: pai.id, acao: 'ativar', corpo: { versao: 2 } });
    const ativado = await agirNoCentro(app, c.sessao, { id: filho.id, acao: 'ativar', corpo: { versao: 2 } });

    expect(centroDe(ativado)).toMatchObject({ ativo: true, versao: 3 });
    expect((await auditoriasDoCentro(filho.id)).at(-1)).toEqual({
      acao: 'centro_custo.ativar',
      antes: { ativo: false, versao: 2 },
      depois: { ativo: true, versao: 3 },
    });
  });

  it('desativar o inativo e ativar o ativo → 409 transicao_invalida (maquina centro_custo)', async () => {
    const centro = await criar('C');
    const ativar = await agirNoCentro(app, c.sessao, { id: centro.id, acao: 'ativar', corpo: { versao: 1 } });
    await agirNoCentro(app, c.sessao, { id: centro.id, acao: 'desativar', corpo: { versao: 1 } });
    const desativar = await agirNoCentro(app, c.sessao, {
      id: centro.id,
      acao: 'desativar',
      corpo: { versao: 2 },
    });

    esperarErro(ativar, { status: 409, codigo: 'transicao_invalida' });
    expect(ativar.body).toMatchObject({
      erro: { detalhes: { maquina: 'centro_custo', acao: 'ativar', de: 'ativo' } },
    });
    esperarErro(desativar, { status: 409, codigo: 'transicao_invalida' });
    expect(desativar.body).toMatchObject({ erro: { detalhes: { acao: 'desativar', de: 'inativo' } } });
    expect(await auditoriasDosCentros(c.empresa)).toBe(2);
  });

  it('a versão é conferida antes da transição: versão velha no ativar do ativo → 409 estado_alterado', async () => {
    const centro = await criar('C');
    const resposta = await agirNoCentro(app, c.sessao, {
      id: centro.id,
      acao: 'ativar',
      corpo: { versao: 7 },
    });
    esperarErro(resposta, { status: 409, codigo: 'estado_alterado' });
  });

  it('corpo além da versão → 400 validacao', async () => {
    const centro = await criar('C');
    const resposta = await agirNoCentro(app, c.sessao, {
      id: centro.id,
      acao: 'desativar',
      corpo: { versao: 1, ativo: false },
    });
    esperarErro(resposta, { status: 400, codigo: 'validacao' });
  });
});
