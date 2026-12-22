// S4.F2 · Texto com caractere de controle e data que o banco não representa (ano 0000) nos filtros:
// 400 `validacao` na entrada, nunca o 500 do Postgres. Os valores vizinhos aceitos seguem em 200.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp, type SessaoWeb } from '../modules/auth/__tests__/cenario-de-auth.js';
import {
  criarAdmin,
  encerrarDono,
  entrarComoAdmin,
} from '../modules/plataforma/__tests__/cenario-de-plataforma.js';
import { referencias } from '../modules/titulos/__tests__/cenario-de-titulos.js';

let app: Express;
let daEmpresa: SessaoWeb;
let daPlataforma: SessaoWeb;

async function ler(sessao: SessaoWeb, url: string): Promise<Response> {
  return request(app).get(`/api/v1${url}`).set('Cookie', `sid=${sessao.sid}`);
}

beforeAll(async () => {
  app = novaApp();
  daEmpresa = (await referencias(app)).sessao;
  daPlataforma = await entrarComoAdmin(app, (await criarAdmin()).email);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
  await encerrarDono();
});

describe('S4.F2 · filtros da empresa', () => {
  it.each([
    '/titulos?busca=a%00b',
    '/titulos/totais?busca=a%00b',
    '/pessoas?busca=a%00b',
    '/titulos?vencimentoDe=0000-01-01',
    '/titulos/totais?vencimentoAte=0000-12-31',
    '/parcelas?vencimentoDe=0000-01-01',
  ])('%s → 400 validacao', async (url) => {
    const resposta = await ler(daEmpresa, url);
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });

  it.each(['/titulos?busca=50%25', '/pessoas?busca=Jo%C3%A3o', '/titulos?vencimentoDe=0001-01-01'])(
    '%s → 200',
    async (url) => {
      const resposta = await ler(daEmpresa, url);
      expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    },
  );
});

describe('S4.F2 · filtros da plataforma', () => {
  it.each([
    '/plataforma/organizacoes?busca=a%00b',
    '/plataforma/auditoria?acao=a%00b',
    '/plataforma/auditoria?entidadeTipo=a%00b',
    '/plataforma/auditoria?de=0000-01-01T00:00:00Z',
    '/plataforma/auditoria?de=0001-01-01T00:00:00%2B14:00',
    '/plataforma/auditoria?ate=9999-12-31T23:59:59-14:00',
  ])('%s → 400 validacao', async (url) => {
    const resposta = await ler(daPlataforma, url);
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });

  it.each(['/plataforma/auditoria?de=0001-01-01T00:00:00Z', '/plataforma/auditoria?acao=nao.existe'])(
    '%s → 200',
    async (url) => {
      const resposta = await ler(daPlataforma, url);
      expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    },
  );
});
