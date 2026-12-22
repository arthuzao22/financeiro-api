// S2.2 · módulos ativos da empresa (docs/04 P08, RN-23, D33, D34) no Postgres real: o catálogo do
// código igual ao do banco, /auth/me com os módulos e as permissões filtradas, a assinatura do grupo
// vencendo a própria, e o exigirModulo respondendo 403 modulo_inativo na hora em que a assinatura
// muda (sem cache entre requisições).
import cookieParser from 'cookie-parser';
import express, { type Express, type RequestHandler } from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Env } from '../../../config/env.js';
import type { Banco } from '../../../infra/db/banco.js';
import { montarContainer } from '../../../container.js';
import { ResolvedorDeAssinatura } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import { MODULOS, MODULOS_SEMPRE_ATIVOS } from '../../../domain/permissoes/modulos.js';
import { tratarErros } from '../../../middlewares/erros.js';
import { requestId } from '../../../middlewares/request-id.js';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import {
  assinar as assinarTitular,
  banco,
  criarEmpresa,
  criarGrupo,
  criarUsuario,
  encerrarAssinatura,
  encerrarTudo,
  entrar,
  erroDe,
  lerMe,
  MeResposta,
  novaApp,
  type OpcoesDeAssinatura,
  SEGREDO_COOKIE,
  vincular,
  vincularAoGrupo,
} from '../../auth/__tests__/cenario-de-auth.js';
import { alterar, cenario, criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { AprovacoesPendentesRepository } from '../repositories/aprovacoes-pendentes.repository.js';
import { AssinaturasDaEmpresaRepository } from '../repositories/assinaturas-da-empresa.repository.js';
import { ModulosDaEmpresaService } from '../services/modulos-da-empresa.service.js';

/** Pools dos containers montados aqui (os do `novaApp` o `encerrarTudo` fecha). */
const pools: Banco[] = [];

afterAll(async () => {
  await Promise.all(pools.splice(0).map(async (pool) => pool.encerrar()));
  await encerrarTudo();
});

const SEMPRE = [...MODULOS_SEMPRE_ATIVOS];

interface Assinatura extends OpcoesDeAssinatura {
  readonly organizacaoId?: string;
  readonly grupoId?: string;
}

/** Atalho sobre o `assinar` do cenário: titular pela chave presente. */
async function assinar(assinatura: Assinatura): Promise<string> {
  const { organizacaoId, grupoId, ...opcoes } = assinatura;
  if (organizacaoId !== undefined) return assinarTitular({ organizacaoId }, opcoes);
  if (grupoId !== undefined) return assinarTitular({ grupoId }, opcoes);
  throw new Error('assinatura de teste sem titular');
}

const encerrar = encerrarAssinatura;

/** Empresa (opcionalmente de um grupo) + usuário financeiro + login. */
async function entrarNa(empresa: string): Promise<{ app: Express; sid: string; usuarioId: string }> {
  const app = novaApp();
  const usuario = await criarUsuario();
  await vincular(empresa, usuario.id, { papel: 'financeiro' });
  const sessao = await entrar(app, usuario.email);
  return { app, sid: sessao.sid, usuarioId: usuario.id };
}

async function meDa(app: Express, sid: string): Promise<{ modulos: string[]; permissoes: string[] }> {
  const { dados } = MeResposta.parse((await lerMe(app, sid)).body);
  if (dados.organizacaoAtiva === null) throw new Error('sem empresa ativa');
  return dados.organizacaoAtiva;
}

describe('D33: catálogo de módulos', () => {
  it('MODULOS do código é igual a modulos_do_catalogo() do banco, na mesma ordem', async () => {
    const linhas = z
      .array(z.object({ modulos: z.array(z.string()) }))
      .parse(
        await banco.comSistema(
          async (tx) => tx.$queryRaw<unknown[]>`select modulos_do_catalogo() as modulos`,
        ),
      );
    expect(linhas[0]?.modulos).toEqual([...MODULOS]);
  });
});

describe('GET /auth/me: módulos ativos e permissões filtradas (S2.2)', () => {
  it('D34: empresa sem assinatura vigente tem só os sempre ativos', async () => {
    const { app, sid } = await entrarNa(await criarEmpresa());
    const me = await meDa(app, sid);
    expect(me.modulos).toEqual(SEMPRE);
    expect(me.permissoes).toContain('baixas.registrar');
    expect(me.permissoes).not.toContain('bancario.movimentar');
    expect(me.permissoes).not.toContain('fluxo.ver');
  });

  it('RN-23: assinatura própria → plano + extras + sempre ativos; permissões dos módulos voltam', async () => {
    const empresa = await criarEmpresa();
    await assinar({ organizacaoId: empresa, modulos: ['bancario', 'dre'], extras: ['fiscal'] });
    const { app, sid } = await entrarNa(empresa);
    const me = await meDa(app, sid);
    expect(me.modulos).toEqual([
      'nucleo',
      'contas_a_pagar',
      'contas_a_receber',
      'bancario',
      'dre',
      'relatorios',
      'auditoria',
      'fiscal',
    ]);
    expect(me.permissoes).toEqual(
      expect.arrayContaining(['bancario.movimentar', 'dre.ver', 'fiscal.registrar']),
    );
    expect(me.permissoes).not.toContain('fluxo.ver');
    expect(me.permissoes).not.toContain('cobrancas.emitir');
  });

  it('RN-23: empresa de grupo ativo com assinatura vigente usa o plano do grupo, não o próprio', async () => {
    const { grupoId, titularId } = await criarGrupo();
    await assinar({ organizacaoId: titularId, modulos: ['bancario'] });
    await assinar({ grupoId, modulos: ['grupos', 'fluxo_de_caixa'] });
    const { app, sid, usuarioId } = await entrarNa(titularId);
    await vincularAoGrupo(grupoId, usuarioId);
    const me = await meDa(app, sid);
    expect(me.modulos).toEqual([
      ...SEMPRE.slice(0, 3),
      'fluxo_de_caixa',
      'grupos',
      'relatorios',
      'auditoria',
    ]);
    expect(me.permissoes).toEqual(expect.arrayContaining(['fluxo.ver', 'grupo.consolidado.ver']));
    expect(me.permissoes).not.toContain('bancario.movimentar');
  });

  it('RN-23: assinatura do grupo vencida ou futura não cobre: vale a própria', async () => {
    const { grupoId, titularId } = await criarGrupo();
    await assinar({ organizacaoId: titularId, modulos: ['bancario'] });
    await assinar({ grupoId, modulos: ['grupos'], de: '2020-01-01', ate: '2021-12-31' });
    await assinar({ grupoId, modulos: ['grupos'], de: '2999-01-01' });
    const { app, sid } = await entrarNa(titularId);
    expect((await meDa(app, sid)).modulos).toEqual([...SEMPRE.slice(0, 3), 'bancario', ...SEMPRE.slice(3)]);
  });

  it('RN-23: grupo fora de ativo não cobre: vale a própria', async () => {
    const { grupoId, titularId } = await criarGrupo();
    await assinar({ organizacaoId: titularId, modulos: ['bancario'] });
    await assinar({ grupoId, modulos: ['grupos'] });
    await banco.comSistema(
      async (tx) =>
        tx.$executeRaw`update grupos_economicos set status = 'inativo' where id = ${grupoId}::uuid`,
    );
    const { app, sid } = await entrarNa(titularId);
    expect((await meDa(app, sid)).modulos).toEqual([...SEMPRE.slice(0, 3), 'bancario', ...SEMPRE.slice(3)]);
  });

  it('a assinatura de outra empresa não vaza', async () => {
    const outra = await criarEmpresa();
    await assinar({ organizacaoId: outra, modulos: ['cobranca'] });
    const { app, sid } = await entrarNa(await criarEmpresa());
    expect((await meDa(app, sid)).modulos).toEqual(SEMPRE);
  });
});

function envDeTeste(): Env {
  return Env.carregar({
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    LOG_LEVEL: 'silent',
    COOKIE_SEGREDO: SEGREDO_COOKIE,
    LIMITE_REQUISICOES_POR_MINUTO: '10000',
  });
}

/**
 * Rotas de teste com a cadeia real: autenticar → contextoOrg → exigirModulo → exigir
 * (`/bancario` e `/dre`).
 */
function appComRotaDeBancario(): Express {
  const { middlewares, rastreador, banco: pool } = montarContainer(envDeTeste());
  pools.push(pool);
  const responder: RequestHandler = (req, res) => {
    res.json({ modulos: atorDa(req).listarModulos() });
  };
  return express()
    .use(requestId())
    .use(cookieParser())
    .get(
      '/bancario',
      middlewares.autenticar,
      middlewares.contextoOrg,
      middlewares.exigirModulo('bancario'),
      middlewares.exigir('bancario.movimentar'),
      responder,
    )
    .get(
      '/dre',
      middlewares.autenticar,
      middlewares.contextoOrg,
      middlewares.exigirModulo('dre'),
      middlewares.exigir('dre.ver'),
      responder,
    )
    .use(tratarErros(rastreador));
}

describe('exigirModulo na cadeia real (docs/01 §4)', () => {
  it('módulo fora do plano: 403 modulo_inativo; ligar e desligar valem na requisição seguinte', async () => {
    const empresa = await criarEmpresa();
    const { sid } = await entrarNa(empresa);
    const app = appComRotaDeBancario();
    const chamar = async (): Promise<request.Response> =>
      request(app).get('/bancario').set('Cookie', `sid=${sid}`);

    const antes = await chamar();
    expect(antes.status).toBe(403);
    expect(erroDe(antes)).toMatchObject({ codigo: 'modulo_inativo', detalhes: { modulo: 'bancario' } });

    const assinatura = await assinar({ organizacaoId: empresa, modulos: ['bancario'] });
    expect((await chamar()).status).toBe(200);

    await encerrar(assinatura);
    const depois = await chamar();
    expect(depois.status).toBe(403);
    expect(erroDe(depois).codigo).toBe('modulo_inativo');

    // Religar (nova assinatura desde ontem em UTC, para valer em qualquer fuso do Brasil; a anterior
    // terminou anteontem) devolve o acesso na requisição seguinte.
    await assinar({ organizacaoId: empresa, modulos: ['bancario'], de: diaAnterior(await hojeNoBanco()) });
    expect((await chamar()).status).toBe(200);
  });

  it('módulo fora do plano some do /auth/me e a rota dele responde 403 modulo_inativo', async () => {
    const empresa = await criarEmpresa();
    await assinar({ organizacaoId: empresa, modulos: ['dre'] });
    const { app: real, sid } = await entrarNa(empresa);
    const me = await meDa(real, sid);
    expect(me.modulos).not.toContain('bancario');
    expect(me.permissoes).not.toContain('bancario.movimentar');
    expect(me.permissoes).toContain('dre.ver');
    const teste = appComRotaDeBancario();
    const bancario = await request(teste).get('/bancario').set('Cookie', `sid=${sid}`);
    expect(bancario.status).toBe(403);
    expect(erroDe(bancario)).toMatchObject({ codigo: 'modulo_inativo', detalhes: { modulo: 'bancario' } });
    expect((await request(teste).get('/dre').set('Cookie', `sid=${sid}`)).status).toBe(200);
  });

  it('módulo como extra da assinatura também libera', async () => {
    const empresa = await criarEmpresa();
    await assinar({ organizacaoId: empresa, modulos: [], extras: ['bancario'] });
    const { sid } = await entrarNa(empresa);
    const resposta = await request(appComRotaDeBancario()).get('/bancario').set('Cookie', `sid=${sid}`);
    expect(resposta.status).toBe(200);
  });
});

/** A data de hoje (UTC) do Postgres, "AAAA-MM-DD": o corte do repository usa o now() do banco. */
async function hojeNoBanco(): Promise<string> {
  const linhas = z
    .array(z.object({ hoje: z.string() }))
    .parse(
      await banco.comSistema(
        async (tx) =>
          tx.$queryRaw<unknown[]>`select to_char((now() at time zone 'UTC')::date, 'YYYY-MM-DD') as hoje`,
      ),
    );
  const hoje = linhas[0]?.hoje;
  if (hoje === undefined) throw new Error('sem data do banco');
  return hoje;
}

/** Dia anterior de "AAAA-MM-DD" (sem fuso: aritmética de calendário em UTC). */
function diaAnterior(data: string): string {
  const instante = new Date(`${data}T00:00:00Z`);
  instante.setUTCDate(instante.getUTCDate() - 1);
  return instante.toISOString().slice(0, 10);
}

/** O serviço real com o relógio fixo (a composição usa `new Date()`). */
function servicoComRelogio(agora: Date): ModulosDaEmpresaService {
  return new ModulosDaEmpresaService({
    banco,
    assinaturas: new AssinaturasDaEmpresaRepository(),
    pendentes: new AprovacoesPendentesRepository(),
    resolvedor: new ResolvedorDeAssinatura(),
    agora: () => agora,
  });
}

/** Empresa com fuso de São Paulo e um usuário vinculado (o `comTenant` precisa do par). */
async function empresaEmSaoPaulo(): Promise<{ organizacaoId: string; usuarioId: string }> {
  const organizacaoId = await criarEmpresa();
  await banco.comSistema(
    async (tx) =>
      tx.$executeRaw`update organizacoes set fuso = 'America/Sao_Paulo' where id = ${organizacaoId}::uuid`,
  );
  const usuario = await criarUsuario();
  await vincular(organizacaoId, usuario.id, { papel: 'financeiro' });
  return { organizacaoId, usuarioId: usuario.id };
}

describe('RN-23: vigência no "hoje" do fuso da empresa (America/Sao_Paulo)', () => {
  it('vigência que começa hoje (UTC) ainda não vale às 22h do dia anterior em São Paulo; vale à 0h', async () => {
    const hoje = await hojeNoBanco();
    const empresa = await empresaEmSaoPaulo();
    await assinar({ organizacaoId: empresa.organizacaoId, modulos: ['bancario'], de: hoje });

    // 01:00 UTC de hoje = 22:00 de ontem em São Paulo (UTC−3).
    const as22hDeOntem = await servicoComRelogio(new Date(`${hoje}T01:00:00Z`)).ativosDa(empresa);
    expect(as22hDeOntem.tem('bancario')).toBe(false);
    expect(as22hDeOntem.listar()).toEqual(SEMPRE);

    // 03:00 UTC de hoje = 00:00 de hoje em São Paulo.
    const aMeiaNoite = await servicoComRelogio(new Date(`${hoje}T03:00:00Z`)).ativosDa(empresa);
    expect(aMeiaNoite.tem('bancario')).toBe(true);
  });

  it('vigência que terminou ontem (UTC) ainda vale às 22h de ontem em São Paulo', async () => {
    const hoje = await hojeNoBanco();
    const empresa = await empresaEmSaoPaulo();
    await assinar({
      organizacaoId: empresa.organizacaoId,
      modulos: ['dre'],
      de: '2020-01-01',
      ate: diaAnterior(hoje),
    });

    const as22hDeOntem = await servicoComRelogio(new Date(`${hoje}T01:00:00Z`)).ativosDa(empresa);
    expect(as22hDeOntem.tem('dre')).toBe(true);
    const aMeiaNoite = await servicoComRelogio(new Date(`${hoje}T03:00:00Z`)).ativosDa(empresa);
    expect(aMeiaNoite.tem('dre')).toBe(false);
  });
});

describe('assinaturas: só da plataforma (docs/01 §4)', () => {
  it('nunca aparece numa empresa, nem no plano nem como extra', async () => {
    const noPlano = await criarEmpresa();
    await assinar({ organizacaoId: noPlano, modulos: ['assinaturas', 'fiscal'] });
    const comoExtra = await criarEmpresa();
    await assinar({ organizacaoId: comoExtra, modulos: [], extras: ['assinaturas'] });

    for (const empresa of [noPlano, comoExtra]) {
      const { app, sid } = await entrarNa(empresa);
      expect((await meDa(app, sid)).modulos).not.toContain('assinaturas');
    }
  });
});

describe('D32 (k) × D34: teto de concessão com módulo desligado', () => {
  it('admin sem dre ativo dá dre.ver como extra (200); o membro só usa quando o módulo liga', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const membro = await criarMembro(empresa, { papel: 'operador' });

    const resposta = await alterar(app, membro.vinculoId, {
      sessao,
      corpo: { versao: 1, permissoesExtra: ['dre.ver'] },
    });
    expect(resposta.status).toBe(200);

    const doMembro = await entrar(app, membro.email);
    expect((await meDa(app, doMembro.sid)).permissoes).not.toContain('dre.ver');
    const teste = appComRotaDeBancario();
    const desligado = await request(teste).get('/dre').set('Cookie', `sid=${doMembro.sid}`);
    expect(desligado.status).toBe(403);
    expect(erroDe(desligado)).toMatchObject({ codigo: 'modulo_inativo', detalhes: { modulo: 'dre' } });

    await assinar({ organizacaoId: empresa, modulos: ['dre'] });
    expect((await meDa(app, doMembro.sid)).permissoes).toContain('dre.ver');
    expect((await request(teste).get('/dre').set('Cookie', `sid=${doMembro.sid}`)).status).toBe(200);
  });
});
