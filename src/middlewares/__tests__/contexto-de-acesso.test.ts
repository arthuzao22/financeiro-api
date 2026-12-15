// S1.5 · middlewares de acesso (docs/04 P06): contextoOrg, contextoGrupo, exigir e o registro da
// permissão de cada middleware (permissaoExigidaPor). Sem banco: um app mínimo simula o que o
// `autenticar` deixa na requisição (`req.sessao` e `req.vinculoDaSessao`) e o `tratarErros`
// converte o erro na resposta padronizada. Desde a S2.2 os contextos leem os módulos ativos: aqui
// um leitor em memória com todos os módulos (o filtro por plano está em exigir-modulo.test.ts).
import express, { type RequestHandler } from 'express';
import request, { type Response } from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Ator, DadosAtor } from '../../domain/permissoes/ator.js';
import { RastreadorEmMemoria } from '../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { atorDa, grupoDa, origemDa } from '../../shared/http/contexto-de-acesso.js';
import type { SessaoAutenticada } from '../../shared/http/requisicao.js';
import { contextoGrupo, contextoOrg } from '../contexto-org.js';
import { tratarErros } from '../erros.js';
import { exigir } from '../exigir.js';
import { LeitorDeModulosEmMemoria } from './leitor-de-modulos-em-memoria.js';
import { papelDoMiddleware, permissaoExigidaPor } from '../permissao-da-rota.js';
import { requestId } from '../request-id.js';

/** Todos os módulos ativos: estes testes são do vínculo, não do plano. */
const TODOS = LeitorDeModulosEmMemoria.comTodos();

const USUARIO = '0190a000-0000-7000-8000-000000000001';
const OUTRO_USUARIO = '0190a000-0000-7000-8000-000000000002';
const EMPRESA = '0190a000-0000-7000-8000-0000000000e1';
const OUTRA_EMPRESA = '0190a000-0000-7000-8000-0000000000e2';
const GRUPO = '0190a000-0000-7000-8000-0000000000a1';

/** O que o `autenticar` teria deixado na requisição. `sessao` ausente: o `autenticar` não rodou. */
interface Cena {
  readonly sessao?: SessaoAutenticada;
  readonly vinculo?: DadosAtor | null;
}

const sessaoNa = (organizacaoAtivaId: string | null): SessaoAutenticada => ({
  id: '0190a000-0000-7000-8000-0000000000f1',
  usuarioId: USUARIO,
  organizacaoAtivaId,
});

const vinculo = (dados: Partial<DadosAtor> = {}): DadosAtor => ({
  usuarioId: USUARIO,
  organizacaoId: EMPRESA,
  papel: 'financeiro',
  ...dados,
});

const comGrupo = (dados: Partial<DadosAtor> = {}): DadosAtor =>
  vinculo({ grupo: { grupoId: GRUPO, papel: 'gestor_grupo' }, ...dados });

const naEmpresa = (dados: DadosAtor | null): Cena => ({ sessao: sessaoNa(EMPRESA), vinculo: dados });

function doAtor(ator: Ator | undefined): Record<string, unknown> {
  if (ator === undefined) return { papel: null, organizacaoId: null, grupoDoAtor: null };
  return { papel: ator.papel, organizacaoId: ator.organizacaoId, grupoDoAtor: ator.grupoId };
}

function montar(cena: Cena, ...cadeia: RequestHandler[]): express.Express {
  const simularAutenticar: RequestHandler = (req, _res, next) => {
    if (cena.sessao !== undefined) {
      req.sessao = cena.sessao;
      req.vinculoDaSessao = cena.vinculo ?? null;
      req.solicitante = { usuarioId: cena.sessao.usuarioId, organizacaoId: cena.sessao.organizacaoAtivaId };
    }
    next();
  };
  const responder: RequestHandler = (req, res) => {
    res.json({ ...doAtor(req.ator), grupoId: req.grupoId ?? null, solicitante: req.solicitante ?? null });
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

async function chamar(app: express.Express): Promise<Response> {
  return request(app).get('/rota');
}

function erroDe(resposta: Response): z.infer<typeof CorpoErro>['erro'] {
  return CorpoErro.parse(resposta.body).erro;
}

async function esperarErro(app: express.Express, status: number, codigo: string): Promise<Response> {
  const resposta = await chamar(app);
  expect(resposta.status).toBe(status);
  expect(erroDe(resposta).codigo).toBe(codigo);
  return resposta;
}

describe('contextoOrg', () => {
  it('sessão sem empresa ativa → 403 sem_organizacao_ativa', async () => {
    await esperarErro(
      montar({ sessao: sessaoNa(null), vinculo: null }, contextoOrg(TODOS)),
      403,
      'sem_organizacao_ativa',
    );
  });

  it('põe o Ator da empresa ativa em req.ator e a empresa em req.solicitante', async () => {
    const resposta = await chamar(montar(naEmpresa(vinculo()), contextoOrg(TODOS)));
    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({
      papel: 'financeiro',
      organizacaoId: EMPRESA,
      grupoDoAtor: null,
      grupoId: null,
      solicitante: { usuarioId: USUARIO, organizacaoId: EMPRESA, origem: 'painel' },
    });
  });

  it('vínculo de outra empresa (não a ativa da sessão) → 401 sessao_invalida (falha fechada)', async () => {
    const app = montar(naEmpresa(vinculo({ organizacaoId: OUTRA_EMPRESA })), contextoOrg(TODOS));
    await esperarErro(app, 401, 'sessao_invalida');
  });

  it('vínculo de outro usuário → 401 sessao_invalida', async () => {
    await esperarErro(
      montar(naEmpresa(vinculo({ usuarioId: OUTRO_USUARIO })), contextoOrg(TODOS)),
      401,
      'sessao_invalida',
    );
  });

  it('empresa ativa sem vínculo lido → 401 sessao_invalida', async () => {
    await esperarErro(montar(naEmpresa(null), contextoOrg(TODOS)), 401, 'sessao_invalida');
  });

  it('sem autenticar antes (sem req.sessao) → 401 nao_autenticado', async () => {
    await esperarErro(montar({}, contextoOrg(TODOS)), 401, 'nao_autenticado');
  });

  it('não registra permissão (permissaoExigidaPor → undefined)', () => {
    expect(permissaoExigidaPor(contextoOrg(TODOS))).toBeUndefined();
  });
});

describe('exigir', () => {
  it('permissão do papel passa (financeiro → baixas.registrar)', async () => {
    const resposta = await chamar(
      montar(naEmpresa(vinculo()), contextoOrg(TODOS), exigir('baixas.registrar')),
    );
    expect(resposta.status).toBe(200);
  });

  it('permissão extra passa (operador + extra baixas.registrar)', async () => {
    const dados = vinculo({ papel: 'operador', permissoesExtra: ['baixas.registrar'] });
    const resposta = await chamar(montar(naEmpresa(dados), contextoOrg(TODOS), exigir('baixas.registrar')));
    expect(resposta.status).toBe(200);
  });

  it('permissão fora do papel → 403 sem_permissao com detalhes.permissao', async () => {
    const app = montar(
      naEmpresa(vinculo({ papel: 'operador' })),
      contextoOrg(TODOS),
      exigir('baixas.registrar'),
    );
    const resposta = await esperarErro(app, 403, 'sem_permissao');
    expect(erroDe(resposta).detalhes).toEqual({ permissao: 'baixas.registrar' });
  });

  it('permissão negada (mesmo sendo do papel) → 403 sem_permissao com detalhes.permissao', async () => {
    const dados = vinculo({ permissoesNegadas: ['baixas.registrar'] });
    const app = montar(naEmpresa(dados), contextoOrg(TODOS), exigir('baixas.registrar'));
    const resposta = await esperarErro(app, 403, 'sem_permissao');
    expect(erroDe(resposta).detalhes).toEqual({ permissao: 'baixas.registrar' });
  });

  it('negada vence extra → 403 sem_permissao', async () => {
    const dados = vinculo({
      papel: 'operador',
      permissoesExtra: ['baixas.registrar'],
      permissoesNegadas: ['baixas.registrar'],
    });
    await esperarErro(
      montar(naEmpresa(dados), contextoOrg(TODOS), exigir('baixas.registrar')),
      403,
      'sem_permissao',
    );
  });

  it('gestor de grupo sem a permissão de empresa → 403 sem_permissao (vínculo de grupo não concede permissão de empresa)', async () => {
    const dados = comGrupo({ papel: 'leitura' });
    const app = montar(naEmpresa(dados), contextoOrg(TODOS), exigir('baixas.registrar'));
    const resposta = await esperarErro(app, 403, 'sem_permissao');
    expect(erroDe(resposta).detalhes).toEqual({ permissao: 'baixas.registrar' });
  });

  it('sem contextoOrg antes → 500 erro_interno (erro de programação, falha fechada)', async () => {
    await esperarErro(montar(naEmpresa(vinculo()), exigir('titulos.ver')), 500, 'erro_interno');
  });

  it('montado antes do contextoOrg também falha com 500, nunca passa', async () => {
    await esperarErro(
      montar(naEmpresa(vinculo()), exigir('titulos.ver'), contextoOrg(TODOS)),
      500,
      'erro_interno',
    );
  });

  it('recusa permissão de grupo na montagem (grupo.consolidado.ver)', () => {
    expect(() => {
      Reflect.apply(exigir, undefined, ['grupo.consolidado.ver']);
    }).toThrow(/exigir aceita só permissão de empresa/);
  });

  it('recusa texto fora do catálogo na montagem', () => {
    expect(() => {
      Reflect.apply(exigir, undefined, ['titulos.apagar']);
    }).toThrow(Error);
  });

  it('registra a permissão que confere (permissaoExigidaPor), uma por instância', () => {
    const baixar = exigir('baixas.registrar');
    const ver = exigir('titulos.ver');
    expect(permissaoExigidaPor(baixar)).toBe('baixas.registrar');
    expect(permissaoExigidaPor(ver)).toBe('titulos.ver');
  });
});

describe('contextoGrupo (RN-16: consolidado só com vínculo e permissão no grupo)', () => {
  it('RN-16: sem vínculo de grupo → 403 sem_vinculo_grupo', async () => {
    await esperarErro(
      montar(naEmpresa(vinculo({ papel: 'admin_empresa' })), contextoGrupo(TODOS)),
      403,
      'sem_vinculo_grupo',
    );
  });

  it('RN-16: vínculo de grupo com grupo.consolidado.ver negada → 403 sem_permissao com detalhes.permissao', async () => {
    const dados = vinculo({
      grupo: { grupoId: GRUPO, papel: 'gestor_grupo', permissoesNegadas: ['grupo.consolidado.ver'] },
    });
    const resposta = await esperarErro(montar(naEmpresa(dados), contextoGrupo(TODOS)), 403, 'sem_permissao');
    expect(erroDe(resposta).detalhes).toEqual({ permissao: 'grupo.consolidado.ver' });
  });

  it('RN-16: com vínculo de grupo → passa e preenche req.grupoId, req.ator e req.solicitante', async () => {
    const resposta = await chamar(montar(naEmpresa(comGrupo({ papel: 'leitura' })), contextoGrupo(TODOS)));
    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({
      papel: 'leitura',
      organizacaoId: EMPRESA,
      grupoDoAtor: GRUPO,
      grupoId: GRUPO,
      solicitante: { usuarioId: USUARIO, organizacaoId: EMPRESA, origem: 'painel' },
    });
  });

  it('sessão sem empresa ativa → 403 sem_organizacao_ativa', async () => {
    await esperarErro(
      montar({ sessao: sessaoNa(null), vinculo: null }, contextoGrupo(TODOS)),
      403,
      'sem_organizacao_ativa',
    );
  });

  it('vínculo de outra empresa → 401 sessao_invalida', async () => {
    const app = montar(naEmpresa(comGrupo({ organizacaoId: OUTRA_EMPRESA })), contextoGrupo(TODOS));
    await esperarErro(app, 401, 'sessao_invalida');
  });

  it('D34: ordem dos 403 do contextoGrupo: sem_vinculo_grupo → modulo_inativo → sem_permissao', async () => {
    const semGrupos = new LeitorDeModulosEmMemoria([]);
    const negada = vinculo({
      grupo: { grupoId: GRUPO, papel: 'gestor_grupo', permissoesNegadas: ['grupo.consolidado.ver'] },
    });
    await esperarErro(montar(naEmpresa(vinculo()), contextoGrupo(semGrupos)), 403, 'sem_vinculo_grupo');
    const resposta = await esperarErro(
      montar(naEmpresa(negada), contextoGrupo(semGrupos)),
      403,
      'modulo_inativo',
    );
    expect(erroDe(resposta).detalhes).toEqual({ modulo: 'grupos' });
    await esperarErro(montar(naEmpresa(negada), contextoGrupo(TODOS)), 403, 'sem_permissao');
  });

  it('registra grupo.consolidado.ver (permissaoExigidaPor)', () => {
    expect(permissaoExigidaPor(contextoGrupo(TODOS))).toBe('grupo.consolidado.ver');
  });
});

describe('permissaoExigidaPor e leitura do contexto', () => {
  it('função comum e valores que não são função → undefined', () => {
    const qualquer: RequestHandler = (_req, _res, next) => {
      next();
    };
    expect(permissaoExigidaPor(qualquer)).toBeUndefined();
    expect(permissaoExigidaPor(undefined)).toBeUndefined();
    expect(permissaoExigidaPor('baixas.registrar')).toBeUndefined();
    expect(permissaoExigidaPor({})).toBeUndefined();
  });

  it('atorDa e grupoDa sem o contexto lançam Error (não AppError: vira 500)', () => {
    expect(() => atorDa({})).toThrow(/rota sem contextoOrg\/contextoGrupo/);
    expect(() => grupoDa({})).toThrow(/rota sem contextoGrupo/);
    expect(() => origemDa({})).toThrow(/rota sem contextoOrg\/contextoGrupo antes de ler a origem/);
    expect(() => origemDa({ solicitante: { usuarioId: USUARIO, organizacaoId: EMPRESA } })).toThrow(Error);
  });

  it('origemDa devolve a origem fixada pelo contexto', () => {
    const solicitante = { usuarioId: USUARIO, organizacaoId: EMPRESA, origem: 'painel' } as const;
    expect(origemDa({ solicitante })).toBe('painel');
  });

  it('papelDoMiddleware: contextoOrg e contextoGrupo → contexto; exigir → exigir; outros → undefined', () => {
    expect(papelDoMiddleware(contextoOrg(TODOS))).toBe('contexto');
    expect(papelDoMiddleware(contextoGrupo(TODOS))).toBe('contexto');
    expect(papelDoMiddleware(exigir('titulos.ver'))).toBe('exigir');
    expect(papelDoMiddleware(() => undefined)).toBeUndefined();
    expect(papelDoMiddleware('contexto')).toBeUndefined();
  });
});
