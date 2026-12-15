// S2.4a · exigirSegundoFator (P-19, D35 b, D36). Sem banco: um app mínimo simula o `autenticar` e um
// leitor em memória faz o papel do cadastro e da marca da sessão.
import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { RastreadorEmMemoria } from '../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import type {
  LeitorDeSegundoFator,
  SituacaoDoSegundoFator,
} from '../../shared/http/leitor-de-segundo-fator.js';
import type { SessaoAutenticada } from '../../shared/http/requisicao.js';
import { tratarErros } from '../erros.js';
import { exigirSegundoFator } from '../exigir-segundo-fator.js';
import { exigeSegundoFator, papelDoMiddleware } from '../permissao-da-rota.js';
import { requestId } from '../request-id.js';

const CorpoErro = z.object({ erro: z.object({ codigo: z.string() }) });

const SESSAO: SessaoAutenticada = {
  id: '0190a000-0000-7000-8000-0000000000f1',
  usuarioId: '0190a000-0000-7000-8000-000000000001',
  organizacaoAtivaId: null,
};

class LeitorEmMemoria implements LeitorDeSegundoFator {
  readonly perguntas: SessaoAutenticada[] = [];

  constructor(private readonly resposta: SituacaoDoSegundoFator) {}

  async situacao(sessao: SessaoAutenticada): Promise<SituacaoDoSegundoFator> {
    this.perguntas.push(sessao);
    return Promise.resolve(this.resposta);
  }
}

function montar(leitor: LeitorDeSegundoFator, comSessao = true): express.Express {
  const simularAutenticar: RequestHandler = (req, _res, next) => {
    if (comSessao) req.sessao = SESSAO;
    next();
  };
  const responder: RequestHandler = (_req, res) => {
    res.json({ ok: true });
  };
  return express()
    .use(requestId())
    .get('/plataforma', simularAutenticar, exigirSegundoFator(leitor), responder)
    .use(tratarErros(new RastreadorEmMemoria()));
}

describe('exigirSegundoFator (S2.4a)', () => {
  it('cadastro ativo e sessão confirmada: passa, relendo a situação da sessão atual', async () => {
    const leitor = new LeitorEmMemoria({ cadastroAtivo: true, sessaoConfirmada: true });
    const app = montar(leitor);
    expect((await request(app).get('/plataforma')).status).toBe(200);
    expect((await request(app).get('/plataforma')).status).toBe(200);
    expect(leitor.perguntas).toEqual([SESSAO, SESSAO]);
  });

  it('sem cadastro ativo → 403 segundo_fator_nao_cadastrado', async () => {
    const leitor = new LeitorEmMemoria({ cadastroAtivo: false, sessaoConfirmada: false });
    const resposta = await request(montar(leitor)).get('/plataforma');
    expect(resposta.status).toBe(403);
    expect(CorpoErro.parse(resposta.body).erro.codigo).toBe('segundo_fator_nao_cadastrado');
  });

  it('cadastro ativo e sessão não confirmada → 403 segundo_fator_exigido', async () => {
    const leitor = new LeitorEmMemoria({ cadastroAtivo: true, sessaoConfirmada: false });
    const resposta = await request(montar(leitor)).get('/plataforma');
    expect(resposta.status).toBe(403);
    expect(CorpoErro.parse(resposta.body).erro.codigo).toBe('segundo_fator_exigido');
  });

  it('sem sessão → 401, sem consultar o leitor', async () => {
    const leitor = new LeitorEmMemoria({ cadastroAtivo: true, sessaoConfirmada: true });
    const resposta = await request(montar(leitor, false)).get('/plataforma');
    expect(resposta.status).toBe(401);
    expect(leitor.perguntas).toEqual([]);
  });

  it('registra o papel contexto e a marca do 2FA (catálogo de rotas)', () => {
    const middleware = exigirSegundoFator(
      new LeitorEmMemoria({ cadastroAtivo: true, sessaoConfirmada: true }),
    );
    expect(papelDoMiddleware(middleware)).toBe('contexto');
    expect(exigeSegundoFator(middleware)).toBe(true);
    expect(exigeSegundoFator(() => undefined)).toBe(false);
  });
});
