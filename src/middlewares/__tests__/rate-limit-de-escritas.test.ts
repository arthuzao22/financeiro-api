import express, { type RequestHandler } from 'express';
import { MemoryStore, type Store } from 'express-rate-limit';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { RastreadorEmMemoria } from '../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { tratarErros } from '../erros.js';
import {
  type ArmazemDeLimites,
  limitarEscritaDeAprovacoes,
  limitarEscritaDeRegras,
  limitarEscritaDeTitulos,
} from '../rate-limit.js';
import { requestId } from '../request-id.js';

const USUARIO = 'x-teste-usuario';
const EMPRESA = 'x-teste-empresa';
const LIMITE = 30;

const sessaoDeTeste: RequestHandler = (req, _res, next) => {
  req.sessao = {
    id: 'sessao',
    usuarioId: req.header(USUARIO) ?? '',
    organizacaoAtivaId: req.header(EMPRESA) ?? null,
  };
  next();
};

function montarApp(armazem: ArmazemDeLimites | null = null): express.Express {
  const ok: RequestHandler = (_req, res) => {
    res.status(201).json({ dados: {} });
  };
  return express()
    .use(requestId())
    .use(sessaoDeTeste)
    .post('/regras', ...limitarEscritaDeRegras(armazem), ok)
    .post('/titulos', ...limitarEscritaDeTitulos(armazem), ok)
    .post('/aprovacoes', ...limitarEscritaDeAprovacoes(armazem), ok)
    .use(tratarErros(new RastreadorEmMemoria()));
}

interface Escrita {
  readonly rota: string;
  readonly usuario: string;
  readonly empresa: string;
}

const REGRA: Escrita = { rota: '/regras', usuario: 'ana', empresa: 'zanart' };

async function escrever(app: express.Express, escrita: Escrita): Promise<request.Response> {
  return request(app).post(escrita.rota).set(USUARIO, escrita.usuario).set(EMPRESA, escrita.empresa);
}

async function esgotar(app: express.Express, escrita: Escrita): Promise<void> {
  for (let feitas = 0; feitas < LIMITE; feitas += 1) {
    expect((await escrever(app, escrita)).status).toBe(201);
  }
}

class StoreFora extends MemoryStore implements Store {
  override increment(): Promise<never> {
    return Promise.reject(new Error('valkey fora'));
  }
}

describe('limite das escritas de regras, de títulos e de aprovações', () => {
  it.each(['/regras', '/titulos', '/aprovacoes'])(
    '%s: a 31ª escrita do minuto responde 429',
    async (rota) => {
      const app = montarApp();
      await esgotar(app, { ...REGRA, rota });
      const resposta = await escrever(app, { ...REGRA, rota });
      expect(resposta.status).toBe(429);
      expect(resposta.body).toMatchObject({ erro: { codigo: 'limite_excedido' } });
    },
  );

  it('cada usuário, empresa e recurso tem o próprio balde', async () => {
    const app = montarApp();
    await esgotar(app, REGRA);
    expect((await escrever(app, { ...REGRA, usuario: 'bia' })).status).toBe(201);
    expect((await escrever(app, { ...REGRA, empresa: 'outra' })).status).toBe(201);
    expect((await escrever(app, { ...REGRA, rota: '/titulos' })).status).toBe(201);
    expect((await escrever(app, { ...REGRA, rota: '/aprovacoes' })).status).toBe(201);
  });

  it('usa um store por recurso e, com ele fora, responde 503', async () => {
    const nomes: string[] = [];
    const criar = (nome: string): Store => {
      nomes.push(nome);
      return new StoreFora();
    };
    const app = montarApp({ criar, logger: pino({ level: 'silent' }) });
    const resposta = await escrever(app, REGRA);
    expect(nomes).toEqual([
      'escrita-de-regras-usuario',
      'escrita-de-titulos-usuario',
      'escrita-de-aprovacoes-usuario',
    ]);
    expect(resposta.status).toBe(503);
    expect(resposta.body).toMatchObject({ erro: { codigo: 'limite_indisponivel' } });
  });
});
