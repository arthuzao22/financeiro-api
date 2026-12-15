// S2.2 · exigirModulo e os módulos no contextoOrg/contextoGrupo (docs/04 P08). Sem banco: um app
// mínimo simula o `autenticar` e um leitor em memória faz o papel da assinatura vigente.
import express, { type RequestHandler } from 'express';
import request, { type Response } from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AtorDoTenant, DadosAtor } from '../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../domain/permissoes/modulos-ativos.js';
import type { Modulo } from '../../domain/permissoes/modulos.js';
import { RastreadorEmMemoria } from '../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { atorDa } from '../../shared/http/contexto-de-acesso.js';
import type { LeitorDeModulos } from '../../shared/http/leitor-de-modulos.js';
import { contextoGrupo, contextoOrg } from '../contexto-org.js';
import { tratarErros } from '../erros.js';
import { exigir } from '../exigir.js';
import { exigirModulo } from '../exigir-modulo.js';
import {
  ORDEM_DOS_PAPEIS,
  moduloExigidoPor,
  papelDoMiddleware,
  permissaoExigidaPor,
} from '../permissao-da-rota.js';
import { requestId } from '../request-id.js';

const USUARIO = '0190a000-0000-7000-8000-000000000001';
const EMPRESA = '0190a000-0000-7000-8000-0000000000e1';
const GRUPO = '0190a000-0000-7000-8000-0000000000a1';

/** Leitor em memória: devolve os módulos dados e guarda quem perguntou. */
class LeitorEmMemoria implements LeitorDeModulos {
  readonly perguntas: AtorDoTenant[] = [];

  constructor(private readonly modulos: readonly Modulo[]) {}

  async ativosDa(ator: AtorDoTenant): Promise<ModulosAtivos> {
    this.perguntas.push(ator);
    return Promise.resolve(ModulosAtivos.daAssinatura(this.modulos));
  }
}

const vinculo = (dados: Partial<DadosAtor> = {}): DadosAtor => ({
  usuarioId: USUARIO,
  organizacaoId: EMPRESA,
  papel: 'financeiro',
  ...dados,
});

function montar(dados: DadosAtor, ...cadeia: RequestHandler[]): express.Express {
  const simularAutenticar: RequestHandler = (req, _res, next) => {
    req.sessao = {
      id: '0190a000-0000-7000-8000-0000000000f1',
      usuarioId: USUARIO,
      organizacaoAtivaId: EMPRESA,
    };
    req.vinculoDaSessao = dados;
    next();
  };
  const responder: RequestHandler = (req, res) => {
    const ator = atorDa(req);
    res.json({ modulos: ator.listarModulos(), permissoes: ator.listarPermissoes() });
  };
  return express()
    .use(requestId())
    .use(simularAutenticar)
    .get('/rota', ...cadeia, responder)
    .use(tratarErros(new RastreadorEmMemoria()));
}

const CorpoErro = z.object({
  erro: z.object({ codigo: z.string(), detalhes: z.record(z.string(), z.unknown()) }),
});
const CorpoOk = z.object({ modulos: z.array(z.string()), permissoes: z.array(z.string()) });

async function chamar(app: express.Express): Promise<Response> {
  return request(app).get('/rota');
}

describe('exigirModulo (docs/01 §4)', () => {
  it('módulo ativo passa', async () => {
    const app = montar(vinculo(), contextoOrg(new LeitorEmMemoria(['bancario'])), exigirModulo('bancario'));
    expect((await chamar(app)).status).toBe(200);
  });

  it('módulo desligado: 403 modulo_inativo com detalhes.modulo', async () => {
    const app = montar(vinculo(), contextoOrg(new LeitorEmMemoria([])), exigirModulo('bancario'));
    const resposta = await chamar(app);
    expect(resposta.status).toBe(403);
    expect(CorpoErro.parse(resposta.body).erro).toEqual({
      codigo: 'modulo_inativo',
      detalhes: { modulo: 'bancario' },
    });
  });

  it('modulo_inativo vem antes do sem_permissao (o módulo é conferido primeiro)', async () => {
    const leitor = new LeitorEmMemoria([]);
    const app = montar(
      vinculo({ papel: 'leitura' }),
      contextoOrg(leitor),
      exigirModulo('bancario'),
      exigir('bancario.movimentar'),
    );
    expect(CorpoErro.parse((await chamar(app)).body).erro.codigo).toBe('modulo_inativo');
  });

  it('sem ator na requisição (sem contexto antes) falha fechada com 500', async () => {
    expect((await chamar(montar(vinculo(), exigirModulo('bancario')))).status).toBe(500);
  });

  it('recusa na montagem o módulo só da plataforma e texto fora do catálogo', () => {
    expect(() => exigirModulo('assinaturas')).toThrow(/só da plataforma/);
    const qualquer = z.custom<Modulo>().parse('titulos');
    expect(() => exigirModulo(qualquer)).toThrow(/só módulo do catálogo/);
  });

  it('registra o papel "modulo" e o módulo conferido; não confere permissão', () => {
    const middleware = exigirModulo('fiscal');
    expect(papelDoMiddleware(middleware)).toBe('modulo');
    expect(moduloExigidoPor(middleware)).toBe('fiscal');
    expect(permissaoExigidaPor(middleware)).toBeUndefined();
    expect(moduloExigidoPor(exigir('titulos.ver'))).toBeUndefined();
    expect(moduloExigidoPor('não é função')).toBeUndefined();
  });

  it('ordem da cadeia: contexto → modulo → exigir → idempotencia', () => {
    expect([...ORDEM_DOS_PAPEIS]).toEqual(['contexto', 'modulo', 'exigir', 'idempotencia']);
  });
});

describe('contextoOrg com os módulos da empresa (S2.2)', () => {
  it('pergunta os módulos da empresa ativa da sessão, a cada requisição', async () => {
    const leitor = new LeitorEmMemoria([]);
    const app = montar(vinculo(), contextoOrg(leitor));
    await chamar(app);
    await chamar(app);
    expect(leitor.perguntas).toEqual([
      { usuarioId: USUARIO, organizacaoId: EMPRESA },
      { usuarioId: USUARIO, organizacaoId: EMPRESA },
    ]);
  });

  it('D34: sem assinatura, o Ator só tem as permissões dos sempre ativos', async () => {
    const corpo = CorpoOk.parse((await chamar(montar(vinculo(), contextoOrg(new LeitorEmMemoria([]))))).body);
    expect(corpo.modulos).toEqual([
      'nucleo',
      'contas_a_pagar',
      'contas_a_receber',
      'relatorios',
      'auditoria',
    ]);
    expect(corpo.permissoes).not.toContain('bancario.movimentar');
    expect(corpo.permissoes).toContain('baixas.registrar');
  });

  it('exigir de permissão de módulo desligado responde sem_permissao (sem exigirModulo na cadeia)', async () => {
    const app = montar(vinculo(), contextoOrg(new LeitorEmMemoria([])), exigir('bancario.movimentar'));
    const resposta = await chamar(app);
    expect(resposta.status).toBe(403);
    expect(CorpoErro.parse(resposta.body).erro.codigo).toBe('sem_permissao');
  });

  it('D34: contextoGrupo sem o módulo grupos → 403 modulo_inativo (grupos); com ele, 200', async () => {
    const dados = vinculo({ grupo: { grupoId: GRUPO, papel: 'gestor_grupo' } });
    const sem = await chamar(montar(dados, contextoGrupo(new LeitorEmMemoria([]))));
    expect(sem.status).toBe(403);
    expect(CorpoErro.parse(sem.body).erro).toEqual({
      codigo: 'modulo_inativo',
      detalhes: { modulo: 'grupos' },
    });
    const com = await chamar(montar(dados, contextoGrupo(new LeitorEmMemoria(['grupos']))));
    expect(com.status).toBe(200);
  });

  it('contextoGrupo: sem vínculo de grupo responde sem_vinculo_grupo antes do módulo', async () => {
    const resposta = await chamar(montar(vinculo(), contextoGrupo(new LeitorEmMemoria([]))));
    expect(CorpoErro.parse(resposta.body).erro.codigo).toBe('sem_vinculo_grupo');
  });

  it('contextoGrupo registra o módulo grupos e a permissão do consolidado', () => {
    const middleware = contextoGrupo(new LeitorEmMemoria([]));
    expect(moduloExigidoPor(middleware)).toBe('grupos');
    expect(permissaoExigidaPor(middleware)).toBe('grupo.consolidado.ver');
    expect(papelDoMiddleware(middleware)).toBe('contexto');
    expect(moduloExigidoPor(contextoOrg(new LeitorEmMemoria([])))).toBeUndefined();
  });

  it('erro do leitor (banco fora) vira 500, nunca passa', async () => {
    const quebrado: LeitorDeModulos = { ativosDa: async () => Promise.reject(new Error('banco fora')) };
    expect((await chamar(montar(vinculo(), contextoOrg(quebrado)))).status).toBe(500);
  });
});
