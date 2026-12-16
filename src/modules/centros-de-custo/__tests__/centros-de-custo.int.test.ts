// S3.7 · /centros-custo: smoke do caminho feliz das 6 rotas, com a pré-ordem, a auditoria e as
// regras da árvore (D43 c). As bordas ficam com o QA.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  banco,
  encerrarTudo,
  erroDe,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { cenario } from '../../equipe/__tests__/cenario-de-equipe.js';
import { CentroCustoSchema } from '../openapi/centros-de-custo.respostas.js';

afterAll(encerrarTudo);

const ROTA = '/api/v1/centros-custo';
const CentroResposta = z.object({ dados: CentroCustoSchema.strict() }).strict();
const ListaResposta = z.object({ dados: z.array(CentroCustoSchema.strict()) }).strict();
type Centro = z.infer<typeof CentroCustoSchema>;

function escrita(teste: request.Test, sessao: SessaoWeb): request.Test {
  return teste
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', novaChave('centros'));
}

async function criar(app: Express, sessao: SessaoWeb, corpo: object): Promise<Centro> {
  const resposta = await escrita(request(app).post(ROTA), sessao).send(corpo);
  expect(resposta.status).toBe(201);
  return CentroResposta.parse(resposta.body).dados;
}

/** POST numa ação do centro, pronto para o `.send(corpo)`. */
function post(app: Express, sessao: SessaoWeb, caminho: string): request.Test {
  return escrita(request(app).post(`${ROTA}/${caminho}`), sessao);
}

async function listar(app: Express, sessao: SessaoWeb, consulta = ''): Promise<Centro[]> {
  const resposta = await request(app)
    .get(`${ROTA}${consulta}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf);
  expect(resposta.status).toBe(200);
  return ListaResposta.parse(resposta.body).dados;
}

async function auditoriasDe(id: string): Promise<{ acao: string; antes: unknown; depois: unknown }[]> {
  return banco.comSistema(
    async (tx) => tx.$queryRaw<{ acao: string; antes: unknown; depois: unknown }[]>`
      SELECT acao, antes, depois FROM auditoria_logs
       WHERE entidade_tipo = 'centro_custo' AND entidade_id = ${id}::uuid ORDER BY created_at, id`,
  );
}

describe('/centros-custo', () => {
  it('cria raiz e filho (201), lista em pré-ordem com nível e audita centro_custo.criar', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const adm = await criar(app, sessao, { codigo: 'ADM', nome: 'Administrativo', paiId: null });
    const rh = await criar(app, sessao, { codigo: 'ADM.RH', nome: 'RH', paiId: adm.id });
    await criar(app, sessao, { codigo: 'COM', nome: 'Comercial', paiId: null });

    expect(rh).toMatchObject({ paiId: adm.id, nivel: 2, ativo: true, versao: 1 });
    expect(rh.acoesPermitidas).toEqual(['alterar', 'mover', 'desativar']);
    const lista = await listar(app, sessao);
    expect(lista.map((c) => `${c.codigo}:${String(c.nivel)}`)).toEqual(['ADM:1', 'ADM.RH:2', 'COM:1']);
    expect(await auditoriasDe(rh.id)).toMatchObject([
      { acao: 'centro_custo.criar', depois: { codigo: 'ADM.RH', nome: 'RH', paiId: adm.id, ativo: true } },
    ]);
  });

  it('PATCH altera o nome e audita só o que mudou; sem mudança não sobe a versão', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const centro = await criar(app, sessao, { codigo: 'OPS', nome: 'Operações', paiId: null });
    const patch = async (corpo: object): Promise<Response> =>
      escrita(request(app).patch(`${ROTA}/${centro.id}`), sessao).send(corpo);

    const alterado = await patch({ versao: 1, nome: 'Operação' });
    expect(alterado.status).toBe(200);
    expect(CentroResposta.parse(alterado.body).dados).toMatchObject({ nome: 'Operação', versao: 2 });
    const igual = await patch({ versao: 2, nome: 'Operação' });
    expect(CentroResposta.parse(igual.body).dados.versao).toBe(2);
    expect(await auditoriasDe(centro.id)).toMatchObject([
      { acao: 'centro_custo.criar' },
      {
        acao: 'centro_custo.alterar',
        antes: { nome: 'Operações', versao: 1 },
        depois: { nome: 'Operação', versao: 2 },
      },
    ]);
  });

  it('mover: leva para outro pai e recusa ciclo (422 centro_custo_ciclo)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const a = await criar(app, sessao, { codigo: 'A', nome: 'A', paiId: null });
    const b = await criar(app, sessao, { codigo: 'B', nome: 'B', paiId: null });

    const movido = await post(app, sessao, `${b.id}/mover`).send({ versao: 1, paiId: a.id });
    expect(movido.status).toBe(200);
    expect(CentroResposta.parse(movido.body).dados).toMatchObject({ paiId: a.id, nivel: 2, versao: 2 });
    const ciclo = await post(app, sessao, `${a.id}/mover`).send({ versao: 1, paiId: b.id });
    expect(ciclo.status).toBe(422);
    expect(erroDe(ciclo).codigo).toBe('centro_custo_ciclo');
  });

  it('D43 c: não desativa com filho ativo (422); desativa a folha e reativa', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const pai = await criar(app, sessao, { codigo: 'P', nome: 'Pai', paiId: null });
    const filho = await criar(app, sessao, { codigo: 'P.1', nome: 'Filho', paiId: pai.id });

    const recusa = await post(app, sessao, `${pai.id}/desativar`).send({ versao: 1 });
    expect(recusa.status).toBe(422);
    expect(erroDe(recusa)).toMatchObject({
      codigo: 'centro_custo_com_filho_ativo',
      detalhes: { filhosAtivos: 1 },
    });
    const desativado = await post(app, sessao, `${filho.id}/desativar`).send({ versao: 1 });
    expect(CentroResposta.parse(desativado.body).dados).toMatchObject({
      ativo: false,
      acoesPermitidas: ['alterar', 'mover', 'ativar'],
    });
    const ativado = await post(app, sessao, `${filho.id}/ativar`).send({ versao: 2 });
    expect(CentroResposta.parse(ativado.body).dados).toMatchObject({ ativo: true, versao: 3 });
    expect(await listar(app, sessao, '?ativo=false')).toEqual([]);
  });

  it('código repetido: 409 centro_custo_codigo_existente', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    await criar(app, sessao, { codigo: 'X', nome: 'X', paiId: null });

    const repetido = await escrita(request(app).post(ROTA), sessao).send({
      codigo: 'X',
      nome: 'Y',
      paiId: null,
    });
    expect(repetido.status).toBe(409);
    expect(erroDe(repetido).codigo).toBe('centro_custo_codigo_existente');
  });
});
