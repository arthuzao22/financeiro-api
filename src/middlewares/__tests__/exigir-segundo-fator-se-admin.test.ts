// S2.8 · exigirSegundoFatorSeAdmin (D36, P-19): nas rotas do próprio usuário (notificações), só o
// admin da plataforma ativo passa pelo 2FA; os demais usuários seguem sem consulta ao 2FA.
import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { RastreadorEmMemoria } from '../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import type { LeitorDeAdmin } from '../../shared/http/leitor-de-admin.js';
import type {
  LeitorDeSegundoFator,
  SituacaoDoSegundoFator,
} from '../../shared/http/leitor-de-segundo-fator.js';
import type { SessaoAutenticada } from '../../shared/http/requisicao.js';
import { tratarErros } from '../erros.js';
import { exigirSegundoFatorSeAdmin } from '../exigir-segundo-fator.js';
import { exigeSegundoFator, papelDoMiddleware } from '../permissao-da-rota.js';
import { requestId } from '../request-id.js';

const CorpoErro = z.object({ erro: z.object({ codigo: z.string() }) });

const SESSAO: SessaoAutenticada = {
  id: '0190a000-0000-7000-8000-0000000000f2',
  usuarioId: '0190a000-0000-7000-8000-000000000002',
  organizacaoAtivaId: null,
};

interface Cenario {
  readonly admin: boolean;
  readonly situacao: SituacaoDoSegundoFator;
}

function montar(cenario: Cenario): { app: express.Express; perguntas: SessaoAutenticada[] } {
  const perguntas: SessaoAutenticada[] = [];
  const admin: LeitorDeAdmin = { ehAdminAtivo: async () => Promise.resolve(cenario.admin) };
  const segundoFator: LeitorDeSegundoFator = {
    situacao: async (sessao) => {
      perguntas.push(sessao);
      return Promise.resolve(cenario.situacao);
    },
  };
  const autenticar: RequestHandler = (req, _res, next) => {
    req.sessao = SESSAO;
    next();
  };
  const responder: RequestHandler = (_req, res) => {
    res.json({ ok: true });
  };
  const app = express()
    .use(requestId())
    .get('/notificacoes', autenticar, exigirSegundoFatorSeAdmin({ admin, segundoFator }), responder)
    .use(tratarErros(new RastreadorEmMemoria()));
  return { app, perguntas };
}

const SEM_2FA = { cadastroAtivo: false, sessaoConfirmada: false };
const NAO_CONFIRMADA = { cadastroAtivo: true, sessaoConfirmada: false };
const CONFIRMADA = { cadastroAtivo: true, sessaoConfirmada: true };

describe('exigirSegundoFatorSeAdmin (S2.8)', () => {
  it('usuário comum: passa sem consultar o 2FA', async () => {
    const { app, perguntas } = montar({ admin: false, situacao: SEM_2FA });
    expect((await request(app).get('/notificacoes')).status).toBe(200);
    expect(perguntas).toEqual([]);
  });

  it('admin com 2FA confirmado na sessão: passa', async () => {
    const { app, perguntas } = montar({ admin: true, situacao: CONFIRMADA });
    expect((await request(app).get('/notificacoes')).status).toBe(200);
    expect(perguntas).toEqual([SESSAO]);
  });

  it.each([
    [SEM_2FA, 'segundo_fator_nao_cadastrado'],
    [NAO_CONFIRMADA, 'segundo_fator_exigido'],
  ])('admin sem 2FA confirmado → 403 (%o)', async (situacao, codigo) => {
    const { app } = montar({ admin: true, situacao });
    const resposta = await request(app).get('/notificacoes');
    expect(resposta.status).toBe(403);
    expect(CorpoErro.parse(resposta.body).erro.codigo).toBe(codigo);
  });

  it('tem o papel contexto e não é o exigirSegundoFator do /plataforma', () => {
    const admin: LeitorDeAdmin = { ehAdminAtivo: async () => Promise.resolve(false) };
    const segundoFator: LeitorDeSegundoFator = { situacao: async () => Promise.resolve(SEM_2FA) };
    const middleware = exigirSegundoFatorSeAdmin({ admin, segundoFator });
    expect(papelDoMiddleware(middleware)).toBe('contexto');
    expect(exigeSegundoFator(middleware)).toBe(false);
  });
});
