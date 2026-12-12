import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { criarLogger } from '../../infra/logger.js';
import { ErroValidacao } from '../../shared/errors/index.js';
import { requestId } from '../request-id.js';
import { tratarErros } from '../erros.js';

const montar = (): express.Express =>
  express()
    .use(requestId())
    .get('/quebra', () => {
      throw new Error('banco caiu');
    })
    .get('/validacao', () => {
      throw new ErroValidacao('validacao', [{ caminho: 'valor', mensagem: 'Obrigatório' }]);
    })
    .use(tratarErros(criarLogger('silent')));

describe('tratarErros', () => {
  it('erro inesperado vira 500 erro_interno sem detalhe interno', async () => {
    const resposta = await request(montar()).get('/quebra');
    expect(resposta.status).toBe(500);
    expect(resposta.body).toMatchObject({ erro: { codigo: 'erro_interno', detalhes: {} } });
    expect(JSON.stringify(resposta.body)).not.toContain('banco caiu');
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
});
