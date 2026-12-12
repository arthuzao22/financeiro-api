import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import express, { Router } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { App } from '../../app.js';
import { Env } from '../../config/env.js';
import { montarContainer } from '../../container.js';
import { contratoEmTexto, ROTAS_DOCUMENTADAS } from '../contrato.js';
import { comRegistroDeMontagem, rotasRegistradas } from './rotas-do-express.js';

// O pool do Postgres só conecta no primeiro uso; rotas que tocam o banco respondem 500, não 404.
const env = Env.carregar({
  DATABASE_URL: 'postgres://x:y@localhost:5432/z',
  LOG_LEVEL: 'silent',
  COOKIE_SEGREDO: 'segredo-de-teste-com-mais-de-32-caracteres',
});
const app = comRegistroDeMontagem(() => new App(montarContainer(env)).montar());

const PREFIXO = '/api/v1';
const CorpoErro = z.object({ erro: z.object({ codigo: z.string() }) }).partial();

const Parametro = z.object({ name: z.string(), in: z.string() });
const Operacao = z.object({
  'x-idempotente': z.boolean().optional(),
  parameters: z.array(Parametro).optional(),
  requestBody: z
    .object({
      content: z.object({ 'application/json': z.object({ schema: z.record(z.string(), z.unknown()) }) }),
    })
    .optional(),
});
const Documento = z.object({ paths: z.record(z.string(), z.record(z.string(), Operacao)) });

function operacoesDoJson(): { chave: string; metodo: string; operacao: z.infer<typeof Operacao> }[] {
  const { paths } = Documento.parse(JSON.parse(contratoEmTexto()));
  return Object.entries(paths).flatMap(([chave, metodos]) =>
    Object.entries(metodos).map(([metodo, operacao]) => ({ chave, metodo, operacao })),
  );
}

function chave(metodo: string, caminho: string): string {
  return `${metodo.toUpperCase()} ${caminho}`;
}

const documentadas = ROTAS_DOCUMENTADAS.map((rota) => chave(rota.metodo, `${PREFIXO}${rota.caminho}`));

describe('Contrato OpenAPI (P05)', () => {
  it('contrato/openapi.json está em dia com o código (rode npm run openapi)', () => {
    const commitado = readFileSync(new URL('../../../contrato/openapi.json', import.meta.url), 'utf8');
    expect(commitado.replace(/\r\n/g, '\n')).toBe(contratoEmTexto());
  });

  it('cada operação tem um operationId único', () => {
    const ids = ROTAS_DOCUMENTADAS.map((rota) => rota.operacao);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('não há duas rotas documentadas com o mesmo método e caminho', () => {
    expect(new Set(documentadas).size).toBe(documentadas.length);
  });

  it.each(ROTAS_DOCUMENTADAS.map((rota) => [rota.metodo, rota.caminho] as const))(
    'a rota documentada %s %s existe na API',
    async (metodo, caminho) => {
      const url = `${PREFIXO}${caminho.replace(/:\w+/g, randomUUID())}`;
      const resposta = await request(app)[metodo](url).send({});
      expect(CorpoErro.parse(resposta.body).erro?.codigo).not.toBe('rota_inexistente');
    },
  );

  it('toda rota registrada no Express está no contrato, e vice-versa', () => {
    const registradas = rotasRegistradas(app).map((rota) => chave(rota.metodo, rota.caminho));
    expect(registradas.length).toBeGreaterThan(0);
    expect([...new Set(registradas)].sort()).toEqual([...new Set(documentadas)].sort());
  });

  it('toda mutação declara idempotente: true', () => {
    const semChave = ROTAS_DOCUMENTADAS.filter((rota) => rota.metodo !== 'get' && rota.idempotente !== true);
    expect(semChave.map((rota) => chave(rota.metodo, rota.caminho))).toEqual([]);
  });

  it('no JSON, toda mutação tem x-idempotente e o header Idempotency-Key', () => {
    const mutacoes = operacoesDoJson().filter(({ metodo }) => metodo !== 'get');
    for (const { chave: caminho, metodo, operacao } of mutacoes) {
      const cabecalho = operacao.parameters?.find((p) => p.name === 'Idempotency-Key' && p.in === 'header');
      expect(operacao['x-idempotente'], `${metodo} ${caminho}`).toBe(true);
      expect(cabecalho, `${metodo} ${caminho}`).toBeDefined();
    }
  });

  it('todo corpo declarado recusa campo desconhecido (additionalProperties: false)', () => {
    for (const { chave: caminho, metodo, operacao } of operacoesDoJson()) {
      const schema = operacao.requestBody?.content['application/json'].schema;
      if (schema !== undefined) expect(schema.additionalProperties, `${metodo} ${caminho}`).toBe(false);
    }
  });

  it('regras citam códigos RN-xx válidos (RN-07, RN-07a)', () => {
    const regras = ROTAS_DOCUMENTADAS.flatMap((rota) => rota.regras ?? []);
    expect(regras.filter((regra) => !/^RN-\d+[a-z]?$/.test(regra))).toEqual([]);
  });
});

describe('Listagem de rotas do Express 5 (base da comparação acima)', () => {
  const vazio: express.RequestHandler = (_req, res) => {
    res.end();
  };

  it('acha rotas em sub-routers aninhados, com o caminho completo e todos os métodos', () => {
    const sonda = comRegistroDeMontagem(() => {
      const aplicacao = express();
      aplicacao.use(express.json());
      const titulos = Router().get('/', vazio).post('/:id/baixar', vazio).patch('/:id', vazio);
      aplicacao.use(PREFIXO, Router().use('/titulos', titulos).get('/saude', vazio));
      return aplicacao;
    });
    expect(rotasRegistradas(sonda).map((rota) => chave(rota.metodo, rota.caminho))).toEqual([
      'GET /api/v1/titulos',
      'POST /api/v1/titulos/:id/baixar',
      'PATCH /api/v1/titulos/:id',
      'GET /api/v1/saude',
    ]);
  });

  it('falha alto se um sub-router foi montado fora do registro (prefixo desconhecido)', () => {
    const aplicacao = express();
    aplicacao.use(PREFIXO, Router().get('/x', vazio));
    expect(() => rotasRegistradas(aplicacao)).toThrow(/prefixo desconhecido/);
  });
});
