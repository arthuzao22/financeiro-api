import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { App } from '../../../app.js';
import { Env } from '../../../config/env.js';
import { montarContainer, type Container } from '../../../container.js';
import {
  SaudeController,
  type VerificadorDeConexao,
  type VerificadorDeProntidao,
} from '../controllers/saude.controller.js';

class BancoFalso implements VerificadorDeConexao {
  constructor(private readonly ok: boolean) {}

  verificarConexao(): Promise<boolean> {
    return Promise.resolve(this.ok);
  }
}

const redisFalso = (ok: boolean): VerificadorDeProntidao => ({ pronto: () => ok });

const CorpoDeErro = z.object({ erro: z.object({ codigo: z.string(), requestId: z.string() }) });

function codigoDoErro(corpo: unknown): string {
  return CorpoDeErro.parse(corpo).erro.codigo;
}

// O pool do Postgres só conecta no primeiro uso; estes testes nunca o usam.
const env = Env.carregar({
  DATABASE_URL: 'postgres://x:y@localhost:5432/z',
  LOG_LEVEL: 'silent',
  COOKIE_SEGREDO: 'segredo-de-teste-com-mais-de-32-caracteres',
});

function montarApp(bancoOk: boolean, redis: VerificadorDeProntidao | null = null): ReturnType<App['montar']> {
  const base = montarContainer(env);
  const saude = new SaudeController(new BancoFalso(bancoOk), 'teste', redis);
  const container: Container = { ...base, controllers: { ...base.controllers, saude } };
  return new App(container).montar();
}

describe('GET /api/v1/saude', () => {
  it('responde ok com o banco no ar', async () => {
    const resposta = await request(montarApp(true)).get('/api/v1/saude');
    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ dados: { status: 'ok', banco: true, redis: null, versao: 'teste' } });
    expect(resposta.headers['x-request-id']).toBeDefined();
  });

  it('continua 200 com o Valkey fora (degradação aceita)', async () => {
    const resposta = await request(montarApp(true, redisFalso(false))).get('/api/v1/saude');
    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ dados: { status: 'ok', banco: true, redis: false, versao: 'teste' } });
  });

  it('responde 500 com o banco fora', async () => {
    const resposta = await request(montarApp(false)).get('/api/v1/saude');
    expect(resposta.status).toBe(500);
    expect(resposta.body).toEqual({
      dados: { status: 'degradado', banco: false, redis: null, versao: 'teste' },
    });
  });

  it('usa o x-request-id do cliente quando é seguro e ignora o que não é', async () => {
    const app = montarApp(true);
    const aceito = await request(app).get('/api/v1/saude').set('x-request-id', 'req-do-painel-123');
    expect(aceito.headers['x-request-id']).toBe('req-do-painel-123');
    const recusado = await request(app).get('/api/v1/saude').set('x-request-id', '<script>');
    expect(recusado.headers['x-request-id']).not.toBe('<script>');
  });

  it('aplica os cabeçalhos do Helmet e esconde o x-powered-by', async () => {
    const resposta = await request(montarApp(true)).get('/api/v1/saude');
    expect(resposta.headers['x-content-type-options']).toBe('nosniff');
    expect(resposta.headers['x-powered-by']).toBeUndefined();
  });
});

describe('Erros padronizados do App', () => {
  it('rota inexistente devolve 404 rota_inexistente com o requestId', async () => {
    const resposta = await request(montarApp(true)).get('/api/v1/nada');
    expect(resposta.status).toBe(404);
    expect(codigoDoErro(resposta.body)).toBe('rota_inexistente');
  });

  it('JSON malformado devolve 400 json_invalido', async () => {
    const resposta = await request(montarApp(true))
      .post('/api/v1/saude')
      .set('content-type', 'application/json')
      .send('{"quebrado":');
    expect(resposta.status).toBe(400);
    expect(codigoDoErro(resposta.body)).toBe('json_invalido');
  });

  it('corpo acima de 100 kB devolve 413 corpo_grande', async () => {
    const resposta = await request(montarApp(true))
      .post('/api/v1/saude')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ x: 'y'.repeat(110 * 1024) }));
    expect(resposta.status).toBe(413);
    expect(codigoDoErro(resposta.body)).toBe('corpo_grande');
  });
});
