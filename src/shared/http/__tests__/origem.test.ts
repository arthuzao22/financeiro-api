import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { origemDa } from '../origem.js';

const Origem = z
  .object({ ip: z.string().nullable(), userAgent: z.string().nullable(), requestId: z.string().nullable() })
  .strict();

const montar = (requestId: string): express.Express =>
  express()
    .use((req, _res, next) => {
      req.requestId = requestId;
      next();
    })
    .get('/origem', (req, res) => {
      res.json(origemDa(req));
    });

describe('origemDa', () => {
  it('lê ip, user-agent e requestId da requisição', async () => {
    const resposta = await request(montar('req-123')).get('/origem').set('User-Agent', 'zflow-teste/1.0');
    expect(resposta.status).toBe(200);

    const origem = Origem.parse(resposta.body);
    expect(origem.userAgent).toBe('zflow-teste/1.0');
    expect(origem.requestId).toBe('req-123');
    expect(origem.ip).toContain('127.0.0.1');
  });

  it('sem user-agent devolve null', async () => {
    const resposta = await request(montar('req-1')).get('/origem').unset('User-Agent');
    expect(Origem.parse(resposta.body).userAgent).toBeNull();
  });
});
