import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { requestId } from '../../../middlewares/request-id.js';
import { tratarErros } from '../../../middlewares/erros.js';
import { RastreadorEmMemoria } from '../../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { comCorpo, type AcaoComCorpo } from '../com-corpo.js';
import { ValidadorDeExemplo, type CorpoExemplo } from './validador-de-exemplo.js';

// O tratador de erros só responde se o erro chegou ao `next` (Express 5 encaminha a promise rejeitada).
const montar = (acao: AcaoComCorpo<CorpoExemplo>): express.Express =>
  express()
    .use(requestId())
    .use(express.json())
    .post('/', comCorpo(new ValidadorDeExemplo(), acao))
    .use(tratarErros(new RastreadorEmMemoria()));

describe('comCorpo', () => {
  it('corpo válido chama a ação com o corpo já validado', async () => {
    const acao = vi.fn<AcaoComCorpo<CorpoExemplo>>((_corpo, _req, res) => {
      res.status(201).json({ ok: true });
      return Promise.resolve();
    });

    const resposta = await request(montar(acao)).post('/').send({ nome: 'x', quantidade: 3 });

    expect(resposta.status).toBe(201);
    expect(acao).toHaveBeenCalledOnce();
    expect(acao.mock.calls[0]?.[0]).toEqual({ nome: 'x', quantidade: 3 });
  });

  it('corpo inválido vai ao next como 400 validacao e a ação não é chamada', async () => {
    const acao = vi.fn<AcaoComCorpo<CorpoExemplo>>(() => Promise.resolve());

    const resposta = await request(montar(acao)).post('/').send({ nome: 'x', quantidade: 1, extra: 1 });

    expect(acao).not.toHaveBeenCalled();
    expect(resposta.status).toBe(400);
    expect(resposta.body).toMatchObject({ erro: { codigo: 'validacao' } });
  });

  it('erro assíncrono da ação vai ao next (500 erro_interno, sem vazar a mensagem)', async () => {
    const acao = vi.fn<AcaoComCorpo<CorpoExemplo>>(() => Promise.reject(new Error('falhou depois do await')));

    const resposta = await request(montar(acao)).post('/').send({ nome: 'x', quantidade: 1 });

    expect(acao).toHaveBeenCalledOnce();
    expect(resposta.status).toBe(500);
    expect(resposta.body).toMatchObject({ erro: { codigo: 'erro_interno' } });
    expect(JSON.stringify(resposta.body)).not.toContain('falhou depois do await');
  });
});
