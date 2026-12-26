import express, { Router } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { RastreadorEmMemoria } from '../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { ErroValidacao } from '../../shared/errors/index.js';
import { requestId } from '../request-id.js';
import { tratarErros } from '../erros.js';

const montar = (rastreador = new RastreadorEmMemoria()): express.Express =>
  express()
    .use(requestId())
    .use(express.json({ limit: '1kb' }))
    .get('/quebra', () => {
      throw new Error('banco caiu');
    })
    .get('/decodificacao-interna', () => {
      throw new URIError('URI malformed');
    })
    .get('/validacao', () => {
      throw new ErroValidacao('validacao', [{ caminho: 'valor', mensagem: 'Obrigatório' }]);
    })
    .post('/eco', (_req, res) => {
      res.json({ ok: true });
    })
    .use(
      '/api/v1/titulos',
      Router().get('/:id', () => {
        throw new Error('quebrou com id');
      }),
    )
    .use('/fora-de-rota', () => {
      throw new Error('middleware sem rota');
    })
    .use(tratarErros(rastreador));

describe('tratarErros', () => {
  it('erro inesperado vira 500 erro_interno sem detalhe interno', async () => {
    const resposta = await request(montar()).get('/quebra');
    expect(resposta.status).toBe(500);
    expect(resposta.body).toMatchObject({ erro: { codigo: 'erro_interno', detalhes: {} } });
    expect(JSON.stringify(resposta.body)).not.toContain('banco caiu');
  });

  it('erro inesperado (500) vai ao rastreador com requestId, método e caminho', async () => {
    const rastreador = new RastreadorEmMemoria();
    const resposta = await request(montar(rastreador)).get('/quebra').set('x-request-id', 'req-500-teste');

    expect(resposta.status).toBe(500);
    expect(rastreador.erros).toHaveLength(1);
    const [capturado] = rastreador.erros;
    expect(capturado?.erro).toBeInstanceOf(Error);
    expect(capturado?.contexto).toEqual({ requestId: 'req-500-teste', metodo: 'GET', caminho: '/quebra' });
    expect(rastreador.alertas).toEqual([]);
  });

  it('AppError vira a resposta padronizada com status, código, detalhes e requestId', async () => {
    const resposta = await request(montar()).get('/validacao');
    expect(resposta.status).toBe(400);
    expect(resposta.body).toEqual({
      erro: {
        codigo: 'validacao',
        mensagem: 'Os dados enviados são inválidos.',
        detalhes: { campos: [{ caminho: 'valor', mensagem: 'Obrigatório' }] },
        requestId: resposta.headers['x-request-id'],
      },
    });
  });

  it('AppError, JSON inválido e corpo grande demais não vão ao rastreador', async () => {
    const rastreador = new RastreadorEmMemoria();
    const app = montar(rastreador);

    const validacao = await request(app).get('/validacao');
    const jsonInvalido = await request(app)
      .post('/eco')
      .set('content-type', 'application/json')
      .send('{"a":');
    const grande = await request(app)
      .post('/eco')
      .send({ texto: 'x'.repeat(2048) });

    expect(validacao.status).toBe(400);
    expect(jsonInvalido.status).toBe(400);
    expect(jsonInvalido.body).toMatchObject({ erro: { codigo: 'json_invalido' } });
    expect(grande.status).toBe(413);
    expect(grande.body).toMatchObject({ erro: { codigo: 'corpo_grande' } });
    expect(rastreador.erros).toEqual([]);
    expect(rastreador.alertas).toEqual([]);
  });

  it('id com percent-encoding inválido → 400 validacao, sem ir ao rastreador', async () => {
    const rastreador = new RastreadorEmMemoria();
    const resposta = await request(montar(rastreador)).get('/api/v1/titulos/%E0%A4%A');

    expect(resposta.status).toBe(400);
    expect(resposta.body).toMatchObject({ erro: { codigo: 'validacao', detalhes: { campos: [] } } });
    expect(rastreador.erros).toEqual([]);
  });

  it('URIError do próprio código segue 500 e vai ao rastreador', async () => {
    const rastreador = new RastreadorEmMemoria();
    const resposta = await request(montar(rastreador)).get('/decodificacao-interna');

    expect(resposta.status).toBe(500);
    expect(rastreador.erros).toHaveLength(1);
  });

  it('o caminho enviado é o molde completo da rota (/api/v1/titulos/:id)', async () => {
    const rastreador = new RastreadorEmMemoria();

    await request(montar(rastreador)).get('/api/v1/titulos/0193a1b2-0000-7000-8000-0000000000e1');

    expect(rastreador.erros[0]?.contexto).toMatchObject({ caminho: '/api/v1/titulos/:id' });
  });

  it('o caminho enviado é um molde de rota, nunca o id real nem a query', async () => {
    const rastreador = new RastreadorEmMemoria();
    const id = '0193a1b2-0000-7000-8000-0000000000e1';

    const resposta = await request(montar(rastreador)).get(`/api/v1/titulos/${id}?cpf=12345678909`);

    expect(resposta.status).toBe(500);
    expect(rastreador.erros[0]?.contexto).toMatchObject({ metodo: 'GET' });
    expect(rastreador.erros[0]?.contexto.caminho).toMatch(/\/:id$/);
    expect(JSON.stringify(rastreador.erros[0]?.contexto)).not.toMatch(new RegExp(`${id}|12345678909`));
  });

  it('erro fora de uma rota (middleware) vai com caminho "desconhecida"', async () => {
    const rastreador = new RastreadorEmMemoria();

    const resposta = await request(montar(rastreador)).get('/fora-de-rota/abc');

    expect(resposta.status).toBe(500);
    expect(rastreador.erros[0]?.contexto).toMatchObject({ caminho: 'desconhecida' });
  });
});
