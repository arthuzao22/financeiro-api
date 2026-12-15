// S2.4b · /plataforma/grupos no Postgres real (docs/04 P08, D17, D36 k): criar com a titular
// (FK adiável), incluir e retirar empresa, nomear e destituir gestor (sem DELETE: vínculo
// suspenso), os 409 e 422 principais, auditoria sem empresa (RN-18) e corrida de inclusão.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  auditoriasDo,
  banco,
  criarEmpresa,
  criarGrupo,
  criarUsuario,
  encerrarTudo,
  erroDe,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { GrupoDetalhadoSchema, GrupoSchema } from '../openapi/plataforma-empresas.respostas.js';
import { criarAdmin, encerrarDono, entrarComoAdmin } from './cenario-de-plataforma.js';

const ROTA = '/api/v1/plataforma/grupos';
const GrupoResposta = z.object({ dados: GrupoDetalhadoSchema.strict() }).strict();
const ListaResposta = z
  .object({
    dados: z.array(GrupoSchema.strict()),
    meta: z.object({ proximoCursor: z.string().nullable() }).strict(),
  })
  .strict();
type Grupo = z.infer<typeof GrupoDetalhadoSchema>;

let app: Express;
let admin: SessaoWeb;
let adminId: string;

function escrever(metodo: 'post' | 'delete', caminho: string): request.Test {
  const cliente = request(app);
  const pedido = metodo === 'post' ? cliente.post(`${ROTA}${caminho}`) : cliente.delete(`${ROTA}${caminho}`);
  return pedido
    .set('Cookie', `sid=${admin.sid}`)
    .set('X-CSRF-Token', admin.csrf)
    .set('Idempotency-Key', `chave-${novoUuidV7()}`);
}

function grupoDe(resposta: Response): Grupo {
  return GrupoResposta.parse(resposta.body).dados;
}

async function criarPelaApi(titularOrganizacaoId: string): Promise<Grupo> {
  const resposta = await escrever('post', '').send({ nome: 'Grupo Teste', titularOrganizacaoId });
  expect(resposta.status).toBe(201);
  return grupoDe(resposta);
}

async function grupoDaEmpresa(organizacaoId: string): Promise<string | null> {
  const { grupoId } = await banco.comSistema(async (tx) =>
    tx.organizacao.findUniqueOrThrow({ where: { id: organizacaoId }, select: { grupoId: true } }),
  );
  return grupoId;
}

async function auditoriasDoGrupo(acao: string, grupoId: string): Promise<unknown[]> {
  return (await auditoriasDo(adminId, acao)).filter((a) => a.entidadeId === grupoId);
}

beforeAll(async () => {
  app = novaApp();
  const usuario = await criarAdmin();
  adminId = usuario.id;
  admin = await entrarComoAdmin(app, usuario.email);
});

afterAll(async () => {
  await encerrarDono();
  await encerrarTudo();
});

describe('POST /plataforma/grupos (S2.4b)', () => {
  it('RN-18: cria o grupo ativo com a titular dentro; auditoria sem empresa', async () => {
    const titular = await criarEmpresa({ nome: 'Holding' });
    const grupo = await criarPelaApi(titular);

    expect(grupo).toMatchObject({
      nome: 'Grupo Teste',
      titularOrganizacaoId: titular,
      status: 'ativo',
      empresas: [{ id: titular, titular: true, status: 'ativa' }],
      gestores: [],
    });
    expect(await grupoDaEmpresa(titular)).toBe(grupo.id);
    expect(await auditoriasDoGrupo('plataforma.grupo.criado', grupo.id)).toEqual([
      expect.objectContaining({
        organizacaoId: null,
        entidadeTipo: 'grupo_economico',
        depois: { grupoId: grupo.id, nome: 'Grupo Teste', titularOrganizacaoId: titular, status: 'ativo' },
      }),
    ]);

    const lido = await request(app).get(`${ROTA}/${grupo.id}`).set('Cookie', `sid=${admin.sid}`);
    expect(grupoDe(lido)).toEqual(grupo);
    const lista = await request(app).get(`${ROTA}?limite=200`).set('Cookie', `sid=${admin.sid}`);
    expect(ListaResposta.parse(lista.body).dados.map((g) => g.id)).toContain(grupo.id);
  });

  it('titular em outro grupo → 409 empresa_em_outro_grupo; pendente → 409 organizacao_nao_ativa; inexistente → 404', async () => {
    const { titularId } = await criarGrupo();
    const emGrupo = await escrever('post', '').send({ nome: 'G', titularOrganizacaoId: titularId });
    expect(emGrupo.status).toBe(409);
    expect(erroDe(emGrupo).codigo).toBe('empresa_em_outro_grupo');

    const pendente = await criarEmpresa({ status: 'pendente' });
    const naoAtiva = await escrever('post', '').send({ nome: 'G', titularOrganizacaoId: pendente });
    expect(naoAtiva.status).toBe(409);
    expect(erroDe(naoAtiva).codigo).toBe('organizacao_nao_ativa');

    const inexistente = await escrever('post', '').send({ nome: 'G', titularOrganizacaoId: novoUuidV7() });
    expect(inexistente.status).toBe(404);
  });
});

describe('Empresas do grupo (S2.4b)', () => {
  it('inclui e retira uma empresa; auditoria com os ids', async () => {
    const grupo = await criarPelaApi(await criarEmpresa());
    const empresa = await criarEmpresa({ nome: 'Filial' });

    const incluida = await escrever('post', `/${grupo.id}/empresas`).send({ organizacaoId: empresa });
    expect(incluida.status).toBe(200);
    expect(grupoDe(incluida).empresas.map((e) => e.id)).toContain(empresa);
    expect(await grupoDaEmpresa(empresa)).toBe(grupo.id);

    const retirada = await escrever('delete', `/${grupo.id}/empresas/${empresa}`).send();
    expect(retirada.status).toBe(200);
    expect(grupoDe(retirada).empresas.map((e) => e.id)).not.toContain(empresa);
    expect(await grupoDaEmpresa(empresa)).toBeNull();

    for (const acao of ['plataforma.grupo.empresa_incluida', 'plataforma.grupo.empresa_retirada']) {
      expect(await auditoriasDoGrupo(acao, grupo.id)).toEqual([
        expect.objectContaining({
          organizacaoId: null,
          depois: { grupoId: grupo.id, organizacaoId: empresa },
        }),
      ]);
    }
  });

  it('incluir empresa já em grupo → 409 empresa_em_outro_grupo; suspensa → 409 organizacao_nao_ativa', async () => {
    const grupo = await criarPelaApi(await criarEmpresa());
    const { titularId } = await criarGrupo();
    const emOutro = await escrever('post', `/${grupo.id}/empresas`).send({ organizacaoId: titularId });
    expect(emOutro.status).toBe(409);
    expect(erroDe(emOutro).codigo).toBe('empresa_em_outro_grupo');

    const suspensa = await criarEmpresa({ status: 'suspensa' });
    const naoAtiva = await escrever('post', `/${grupo.id}/empresas`).send({ organizacaoId: suspensa });
    expect(naoAtiva.status).toBe(409);
    expect(erroDe(naoAtiva).codigo).toBe('organizacao_nao_ativa');
  });

  it('retirar a titular → 409 titular_do_grupo; empresa fora do grupo → 404', async () => {
    const titular = await criarEmpresa();
    const grupo = await criarPelaApi(titular);

    const daTitular = await escrever('delete', `/${grupo.id}/empresas/${titular}`).send();
    expect(daTitular.status).toBe(409);
    expect(erroDe(daTitular).codigo).toBe('titular_do_grupo');
    expect(await grupoDaEmpresa(titular)).toBe(grupo.id);

    const fora = await escrever('delete', `/${grupo.id}/empresas/${await criarEmpresa()}`).send();
    expect(fora.status).toBe(404);
  });

  it('corrida: a mesma empresa incluída em dois grupos ao mesmo tempo → uma 200, a outra 409', async () => {
    const [a, b] = [await criarPelaApi(await criarEmpresa()), await criarPelaApi(await criarEmpresa())];
    const empresa = await criarEmpresa();

    const respostas = await Promise.all(
      [a, b].map(async (grupo) => escrever('post', `/${grupo.id}/empresas`).send({ organizacaoId: empresa })),
    );

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect([a.id, b.id]).toContain(await grupoDaEmpresa(empresa));
  });
});

describe('Gestores do grupo (S2.4b, D36 k)', () => {
  it('nomeia, destitui (vínculo suspenso, sem apagar) e nomeia de novo; auditoria', async () => {
    const grupo = await criarPelaApi(await criarEmpresa());
    const usuario = await criarUsuario();

    const nomeado = await escrever('post', `/${grupo.id}/gestores`).send({
      email: usuario.email.toUpperCase(),
    });
    expect(nomeado.status).toBe(200);
    expect(grupoDe(nomeado).gestores).toEqual([
      expect.objectContaining({ usuarioId: usuario.id, email: usuario.email, status: 'ativo' }),
    ]);

    const repetido = await escrever('post', `/${grupo.id}/gestores`).send({ email: usuario.email });
    expect(repetido.status).toBe(409);
    expect(erroDe(repetido).codigo).toBe('gestor_existente');

    const destituido = await escrever('delete', `/${grupo.id}/gestores/${usuario.id}`).send();
    expect(destituido.status).toBe(200);
    expect(grupoDe(destituido).gestores).toEqual([
      expect.objectContaining({ usuarioId: usuario.id, status: 'suspenso' }),
    ]);

    const deNovo = await escrever('delete', `/${grupo.id}/gestores/${usuario.id}`).send();
    expect(deNovo.status).toBe(409);
    expect(erroDe(deNovo).codigo).toBe('transicao_invalida');

    const renomeado = await escrever('post', `/${grupo.id}/gestores`).send({ email: usuario.email });
    expect(grupoDe(renomeado).gestores).toEqual([
      expect.objectContaining({ usuarioId: usuario.id, status: 'ativo' }),
    ]);

    expect(await auditoriasDoGrupo('plataforma.grupo.gestor_nomeado', grupo.id)).toHaveLength(2);
    const destituicoes = await auditoriasDoGrupo('plataforma.grupo.gestor_destituido', grupo.id);
    expect(destituicoes).toHaveLength(1);
    expect(destituicoes[0]).toMatchObject({ organizacaoId: null, depois: { usuarioId: usuario.id } });
  });

  it('e-mail sem conta → 422 usuario_inexistente; conta inativa → 422 usuario_inativo; nunca gestor → 404', async () => {
    const grupo = await criarPelaApi(await criarEmpresa());
    const semConta = await escrever('post', `/${grupo.id}/gestores`).send({
      email: `nada-${novoUuidV7()}@teste.local`,
    });
    expect(semConta.status).toBe(422);
    expect(erroDe(semConta).codigo).toBe('usuario_inexistente');

    const inativo = await criarUsuario({ ativo: false });
    const respostaInativo = await escrever('post', `/${grupo.id}/gestores`).send({ email: inativo.email });
    expect(respostaInativo.status).toBe(422);
    expect(erroDe(respostaInativo).codigo).toBe('usuario_inativo');

    const nunca = await escrever('delete', `/${grupo.id}/gestores/${inativo.id}`).send();
    expect(nunca.status).toBe(404);
  });

  it('grupo inexistente → 404', async () => {
    const resposta = await escrever('post', `/${novoUuidV7()}/gestores`).send({ email: 'x@teste.local' });
    expect(resposta.status).toBe(404);
  });
});
