// S6.F2 · Texto com meio caractere (surrogate solto) no corpo e `:id` com percent-encoding inválido:
// 400 em toda rota, nunca o 500 do Postgres ou do Express.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp, type SessaoWeb } from '../modules/auth/__tests__/cenario-de-auth.js';
import { referencias } from '../modules/titulos/__tests__/cenario-de-titulos.js';

const ID = '019b0000-0000-7000-8000-00000000000a';

let app: Express;
let sessao: SessaoWeb;

beforeAll(async () => {
  app = novaApp();
  ({ sessao } = await referencias(app));
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('S6.F2 · entrada malformada', () => {
  it.each([
    [`/movimentacoes/${ID}/estornar`, '{"dataEfetiva":"2027-01-10","justificativa":"\\ud800 pago em dobro"}'],
    [`/titulos/${ID}/baixas`, '{"descricao":"\\udc00 baixa"}'],
    [`/titulos/${ID}/cancelar`, '{"justificativa":"pago em dobro \\ud83d"}'],
    ['/titulos', '{"rateio":[{"\\ud800":1}]}'],
  ])('POST %s com meio caractere → 400 json_invalido', async (url, corpo) => {
    const resposta = await request(app)
      .post(`/api/v1${url}`)
      .set('Cookie', `sid=${sessao.sid}`)
      .set('content-type', 'application/json')
      .send(corpo);
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(400);
    expect(erroDe(resposta).codigo).toBe('json_invalido');
  });

  it.each(['/titulos/%E0%A4%A', '/pessoas/%'])('GET %s → 400 validacao, com ou sem sessão', async (url) => {
    const semSessao = await request(app).get(`/api/v1${url}`);
    const comSessao = await request(app).get(`/api/v1${url}`).set('Cookie', `sid=${sessao.sid}`);
    for (const resposta of [semSessao, comSessao]) {
      expect(resposta.status, JSON.stringify(resposta.body)).toBe(400);
      expect(erroDe(resposta).codigo).toBe('validacao');
    }
  });
});
