// S3.7 · /centros-custo: corridas sob a trava da árvore (Promise.all), papéis (só cadastros.ver,
// sem cadastros.ver), idempotência e RLS entre empresas (D49 a, e).
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  banco,
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { cenario, criarMembro, type CenarioDeEquipe } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  agirNoCentro,
  alterarCentro,
  auditoriasDosCentros,
  centroCriado,
  centroDoCodigo,
  centrosNoBanco,
  escrita,
  esperarErro,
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

async function criar(codigo: string, paiId: string | null = null): Promise<Centro> {
  return centroCriado(app, c.sessao, { codigo, paiId });
}

function status(respostas: readonly Response[]): number[] {
  return respostas.map((resposta) => resposta.status).sort();
}

function recusada(respostas: readonly Response[]): Response {
  const achada = respostas.find((resposta) => resposta.status >= 400);
  if (achada === undefined) throw new Error('nenhuma resposta recusada');
  return achada;
}

describe('corridas: toda escrita passa pela mesma trava da árvore', () => {
  it('mover cruzado (A sob B e B sob A) → um 200 e um 422 centro_custo_ciclo; sem ciclo gravado', async () => {
    const a = await criar('A');
    const b = await criar('B');

    const respostas = await Promise.all([
      agirNoCentro(app, c.sessao, { id: a.id, acao: 'mover', corpo: { versao: 1, paiId: b.id } }),
      agirNoCentro(app, c.sessao, { id: b.id, acao: 'mover', corpo: { versao: 1, paiId: a.id } }),
    ]);

    expect(status(respostas)).toEqual([200, 422]);
    expect(erroDe(recusada(respostas)).codigo).toBe('centro_custo_ciclo');
    const lista = await listarCentros(app, c.sessao);
    expect(lista.filter((centro) => centro.paiId === null)).toHaveLength(1);
    expect(lista.map((centro) => centro.nivel).sort()).toEqual([1, 2]);
    expect(await auditoriasDosCentros(c.empresa)).toBe(3);
  });

  it('dois PATCH com a mesma versão → um 200 e um 409 estado_alterado; uma auditoria de alterar', async () => {
    const centro = await criar('C');

    const respostas = await Promise.all([
      alterarCentro(app, c.sessao, { id: centro.id, corpo: { versao: 1, nome: 'Um' } }),
      alterarCentro(app, c.sessao, { id: centro.id, corpo: { versao: 1, nome: 'Outro' } }),
    ]);

    expect(status(respostas)).toEqual([200, 409]);
    expect(erroDe(recusada(respostas)).codigo).toBe('estado_alterado');
    expect(await centroDoCodigo(app, c.sessao, 'C')).toMatchObject({ versao: 2 });
    expect(await auditoriasDosCentros(c.empresa)).toBe(2);
  });

  it('dois POST com o mesmo código → um 201 e um 409 centro_custo_codigo_existente', async () => {
    const corpo = { codigo: 'DUP', nome: 'Dup', paiId: null };

    const respostas = await Promise.all([
      postarCentro(app, c.sessao, corpo),
      postarCentro(app, c.sessao, corpo),
    ]);

    expect(status(respostas)).toEqual([201, 409]);
    expect(erroDe(recusada(respostas)).codigo).toBe('centro_custo_codigo_existente');
    expect(await centrosNoBanco(c.empresa)).toBe(1);
  });

  it('desativar o pai × criar filho ativo nele → só um passa; nunca fica filho ativo sob pai inativo', async () => {
    const pai = await criar('P');

    const [desativar, criarFilho] = await Promise.all([
      agirNoCentro(app, c.sessao, { id: pai.id, acao: 'desativar', corpo: { versao: 1 } }),
      postarCentro(app, c.sessao, { codigo: 'P.1', nome: 'Filho', paiId: pai.id }),
    ]);

    const lista = await listarCentros(app, c.sessao);
    const paiDepois = lista.find((centro) => centro.id === pai.id);
    const filho = lista.find((centro) => centro.codigo === 'P.1');
    if (paiDepois?.ativo === true) {
      expect([criarFilho.status, desativar.status, erroDe(desativar).codigo]).toEqual([
        201,
        422,
        'centro_custo_com_filho_ativo',
      ]);
      expect(filho?.ativo).toBe(true);
      return;
    }
    expect([desativar.status, criarFilho.status, erroDe(criarFilho).codigo]).toEqual([
      200,
      422,
      'centro_custo_pai_inativo',
    ]);
    expect(filho).toBeUndefined();
  });
});

describe('papéis (D49 a)', () => {
  async function escritasDe(sessao: SessaoWeb, alvo: Centro): Promise<Response[]> {
    return [
      await postarCentro(app, sessao, { codigo: 'X', nome: 'X', paiId: null }),
      await alterarCentro(app, sessao, { id: alvo.id, corpo: { versao: 1, nome: 'X' } }),
      await agirNoCentro(app, sessao, { id: alvo.id, acao: 'mover', corpo: { versao: 1, paiId: null } }),
      await agirNoCentro(app, sessao, { id: alvo.id, acao: 'desativar', corpo: { versao: 1 } }),
      await agirNoCentro(app, sessao, { id: alvo.id, acao: 'ativar', corpo: { versao: 1 } }),
    ];
  }

  it('só cadastros.ver (operador) → 403 sem_permissao nas 5 escritas, sem efeito', async () => {
    const alvo = await criar('ALVO');
    const operador = await entrar(app, (await criarMembro(c.empresa, { papel: 'operador' })).email);

    const respostas = await escritasDe(operador, alvo);

    for (const resposta of respostas) {
      expect(resposta.status).toBe(403);
      expect(erroDe(resposta)).toMatchObject({
        codigo: 'sem_permissao',
        detalhes: { permissao: 'cadastros.gerenciar' },
      });
    }
    expect(await centrosNoBanco(c.empresa)).toBe(1);
    expect(await auditoriasDosCentros(c.empresa)).toBe(1);
    expect(await centroDoCodigo(app, c.sessao, 'ALVO')).toMatchObject({ nome: 'Centro ALVO', versao: 1 });
  });

  it('só cadastros.ver: GET 200 com acoesPermitidas vazias (ativo e inativo)', async () => {
    const pai = await criar('P');
    const filho = await criar('P.1', pai.id);
    await agirNoCentro(app, c.sessao, { id: filho.id, acao: 'desativar', corpo: { versao: 1 } });
    const operador = await entrar(app, (await criarMembro(c.empresa, { papel: 'operador' })).email);

    const lista = await listarCentros(app, operador);

    expect(lista).toHaveLength(2);
    expect(lista.every((centro) => centro.acoesPermitidas.length === 0)).toBe(true);
  });

  it('sem cadastros.ver (negada) → 403 sem_permissao no GET', async () => {
    const membro = await criarMembro(c.empresa, { papel: 'leitura', negadas: ['cadastros.ver'] });
    const semVer = await entrar(app, membro.email);

    const resposta = await leitura(request(app).get(ROTA_CENTROS), semVer);

    esperarErro(resposta, { status: 403, codigo: 'sem_permissao' });
  });
});

describe('idempotência', () => {
  const corpo = { codigo: 'IDEM', nome: 'Idempotente', paiId: null };

  it('replay do POST → mesma resposta, um centro e uma auditoria', async () => {
    const chave = novaChave('centros');
    const enviar = async (): Promise<Response> =>
      escrita(request(app).post(ROTA_CENTROS), c.sessao, chave).send(corpo);

    const primeira = await enviar();
    const replay = await enviar();

    expect([primeira.status, replay.status]).toEqual([201, 201]);
    expect(replay.body).toEqual(primeira.body);
    expect(await centrosNoBanco(c.empresa)).toBe(1);
    expect(await auditoriasDosCentros(c.empresa)).toBe(1);
  });

  it('replay do desativar → 200 igual, sem transicao_invalida e sem segunda auditoria', async () => {
    const centro = await criar('C');
    const chave = novaChave('centros');
    const enviar = async (): Promise<Response> =>
      escrita(request(app).post(`${ROTA_CENTROS}/${centro.id}/desativar`), c.sessao, chave).send({
        versao: 1,
      });

    const primeira = await enviar();
    const replay = await enviar();

    expect([primeira.status, replay.status]).toEqual([200, 200]);
    expect(replay.body).toEqual(primeira.body);
    expect(await auditoriasDosCentros(c.empresa)).toBe(2);
  });

  it('mesma chave com outro corpo → 409 idempotencia_conflito, sem segundo centro', async () => {
    const chave = novaChave('centros');
    await escrita(request(app).post(ROTA_CENTROS), c.sessao, chave).send(corpo);

    const conflito = await escrita(request(app).post(ROTA_CENTROS), c.sessao, chave).send({
      ...corpo,
      codigo: 'IDEM2',
    });

    esperarErro(conflito, { status: 409, codigo: 'idempotencia_conflito' });
    expect(await centrosNoBanco(c.empresa)).toBe(1);
  });

  it('sem Idempotency-Key → 400 idempotency_key_obrigatoria', async () => {
    const resposta = await leitura(request(app).post(ROTA_CENTROS), c.sessao).send(corpo);
    esperarErro(resposta, { status: 400, codigo: 'idempotency_key_obrigatoria' });
    expect(await centrosNoBanco(c.empresa)).toBe(0);
  });
});

describe('isolamento entre empresas', () => {
  it('RLS: B não lê nem altera os centros de A (0 linhas no banco, 404 nas escritas)', async () => {
    const pai = await criar('A');
    const deA = await criar('A.1', pai.id);
    const b = await cenario(app, { nomeDaEmpresa: 'B' });
    await centroCriado(app, b.sessao, { codigo: 'B' });

    const vistosPorB = await banco.comTenant(
      { organizacaoId: b.empresa, usuarioId: b.ator.usuarioId },
      async (tx) =>
        tx.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total FROM centros_custo WHERE organizacao_id = ${c.empresa}::uuid`,
    );
    const respostas = [
      await alterarCentro(app, b.sessao, { id: deA.id, corpo: { versao: 1, nome: 'Invadido' } }),
      await agirNoCentro(app, b.sessao, { id: deA.id, acao: 'mover', corpo: { versao: 1, paiId: null } }),
      await agirNoCentro(app, b.sessao, { id: deA.id, acao: 'desativar', corpo: { versao: 1 } }),
      await agirNoCentro(app, b.sessao, { id: pai.id, acao: 'ativar', corpo: { versao: 1 } }),
    ];

    expect((await listarCentros(app, b.sessao)).map((centro) => centro.codigo)).toEqual(['B']);
    expect(vistosPorB).toEqual([{ total: 0 }]);
    for (const resposta of respostas) esperarErro(resposta, { status: 404, codigo: 'nao_encontrado' });
    expect(await centroDoCodigo(app, c.sessao, 'A.1')).toMatchObject({
      nome: 'Centro A.1',
      paiId: pai.id,
      ativo: true,
      versao: 1,
    });
    expect(await auditoriasDosCentros(c.empresa)).toBe(2);
  });

  it('B não usa centro de A como pai (criar e mover) → 422 centro_custo_pai_inexistente', async () => {
    const deA = await criar('A');
    const b = await cenario(app, { nomeDaEmpresa: 'B' });
    const deB = await centroCriado(app, b.sessao, { codigo: 'B' });

    const criarSobA = await postarCentro(app, b.sessao, { codigo: 'B.1', nome: 'X', paiId: deA.id });
    const moverSobA = await agirNoCentro(app, b.sessao, {
      id: deB.id,
      acao: 'mover',
      corpo: { versao: 1, paiId: deA.id },
    });

    esperarErro(criarSobA, { status: 422, codigo: 'centro_custo_pai_inexistente' });
    esperarErro(moverSobA, { status: 422, codigo: 'centro_custo_pai_inexistente' });
    expect(await centrosNoBanco(b.empresa)).toBe(1);
  });
});
