// S2.3 · exigirAdminPlataforma (docs/04 P08, D35). Sem banco: um app mínimo simula o `autenticar`
// e um leitor em memória faz o papel de `usuarios.admin_plataforma AND ativo`.
import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { RastreadorEmMemoria } from '../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { adminDa } from '../../shared/http/contexto-de-acesso.js';
import type { LeitorDeAdmin } from '../../shared/http/leitor-de-admin.js';
import { tratarErros } from '../erros.js';
import { exigirAdminPlataforma } from '../exigir-admin-plataforma.js';
import {
  exigeAdminPlataforma,
  moduloExigidoPor,
  papelDoMiddleware,
  permissaoExigidaPor,
} from '../permissao-da-rota.js';
import { requestId } from '../request-id.js';

const CorpoErro = z.object({ erro: z.object({ codigo: z.string() }) });

const USUARIO = '0190a000-0000-7000-8000-000000000001';

/** Responde com o que está na lista e guarda quem perguntou (cada requisição pergunta de novo). */
class LeitorEmMemoria implements LeitorDeAdmin {
  readonly perguntas: string[] = [];

  constructor(private readonly admins: ReadonlySet<string>) {}

  async ehAdminAtivo(usuarioId: string): Promise<boolean> {
    this.perguntas.push(usuarioId);
    return Promise.resolve(this.admins.has(usuarioId));
  }
}

function montar(leitor: LeitorDeAdmin, comSessao = true): express.Express {
  const simularAutenticar: RequestHandler = (req, _res, next) => {
    if (comSessao) {
      req.sessao = {
        id: '0190a000-0000-7000-8000-0000000000f1',
        usuarioId: USUARIO,
        organizacaoAtivaId: null,
      };
    }
    next();
  };
  const responder: RequestHandler = (req, res) => {
    res.json({ admin: adminDa(req) });
  };
  return express()
    .use(requestId())
    .get('/plataforma', simularAutenticar, exigirAdminPlataforma(leitor), responder)
    .use(tratarErros(new RastreadorEmMemoria()));
}

describe('exigirAdminPlataforma (S2.3)', () => {
  it('admin ativo passa e req.admin traz o usuário da sessão, sem empresa ativa', async () => {
    const resposta = await request(montar(new LeitorEmMemoria(new Set([USUARIO])))).get('/plataforma');
    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ admin: { usuarioId: USUARIO } });
  });

  it('quem não é admin ativo recebe 403 somente_admin_plataforma', async () => {
    const resposta = await request(montar(new LeitorEmMemoria(new Set()))).get('/plataforma');
    expect(resposta.status).toBe(403);
    expect(CorpoErro.parse(resposta.body).erro.codigo).toBe('somente_admin_plataforma');
  });

  it('relê o banco a cada requisição (sem cache)', async () => {
    const leitor = new LeitorEmMemoria(new Set([USUARIO]));
    const app = montar(leitor);
    await request(app).get('/plataforma');
    await request(app).get('/plataforma');
    expect(leitor.perguntas).toEqual([USUARIO, USUARIO]);
  });

  it('sem sessão: 401, sem perguntar ao banco', async () => {
    const leitor = new LeitorEmMemoria(new Set([USUARIO]));
    const resposta = await request(montar(leitor, false)).get('/plataforma');
    expect(resposta.status).toBe(401);
    expect(leitor.perguntas).toEqual([]);
  });

  it('marca o papel contexto e a conferência de admin, sem permissão nem módulo', () => {
    const manipulador = exigirAdminPlataforma(new LeitorEmMemoria(new Set()));
    expect(papelDoMiddleware(manipulador)).toBe('contexto');
    expect(exigeAdminPlataforma(manipulador)).toBe(true);
    expect(permissaoExigidaPor(manipulador)).toBeUndefined();
    expect(moduloExigidoPor(manipulador)).toBeUndefined();
    expect(exigeAdminPlataforma(() => undefined)).toBe(false);
  });

  it('adminDa sem o middleware antes é erro de programação', () => {
    expect(() => adminDa({})).toThrow(/exigirAdminPlataforma/);
  });
});
