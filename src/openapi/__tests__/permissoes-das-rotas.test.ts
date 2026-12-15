// S1.5 · catálogo de permissões × cadeia do Express (docs/04 P06). S2.2 · módulo × exigirModulo (P08).
import express, { type RequestHandler, Router } from 'express';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { App } from '../../app.js';
import { Env } from '../../config/env.js';
import { montarContainer } from '../../container.js';
import { contextoGrupo, contextoOrg } from '../../middlewares/contexto-org.js';
import { ArmazemDeIdempotenciaEmMemoria } from '../../infra/idempotencia/__tests__/armazem-de-idempotencia-em-memoria.js';
import { exigir } from '../../middlewares/exigir.js';
import { exigirAdminPlataforma } from '../../middlewares/exigir-admin-plataforma.js';
import { exigirModulo } from '../../middlewares/exigir-modulo.js';
import { exigirSegundoFator } from '../../middlewares/exigir-segundo-fator.js';
import { LeitorDeModulosEmMemoria } from '../../middlewares/__tests__/leitor-de-modulos-em-memoria.js';
import { idempotencia } from '../../middlewares/idempotencia.js';
import type { RotaDocumentada } from '../../shared/http/documentacao.js';
import type { LeitorDeAdmin } from '../../shared/http/leitor-de-admin.js';
import type { LeitorDeSegundoFator } from '../../shared/http/leitor-de-segundo-fator.js';
import { ROTAS_DOCUMENTADAS } from '../contrato.js';
import { violacoesDePermissao } from './permissoes-das-rotas.js';
import { comRegistroDeMontagem, rotasComCadeia } from './rotas-do-express.js';

const env = Env.carregar({
  DATABASE_URL: 'postgres://x:y@localhost:5432/z',
  LOG_LEVEL: 'silent',
  COOKIE_SEGREDO: 'segredo-de-teste-com-mais-de-32-caracteres',
});

const PREFIXO = '/api/v1';

const leitor = LeitorDeModulosEmMemoria.comTodos();

/** Ninguém é admin: o teste só olha a cadeia, nunca chama a rota. */
const leitorDeAdmin: LeitorDeAdmin = { ehAdminAtivo: async () => Promise.resolve(false) };

/** Ninguém confirmou o 2FA: o teste só olha a cadeia, nunca chama a rota. */
const leitorDe2fa: LeitorDeSegundoFator = {
  situacao: async () => Promise.resolve({ cadastroAtivo: false, sessaoConfirmada: false }),
};

const vazio: RequestHandler = (_req, res) => {
  res.end();
};

function rota(
  caminho: string,
  permissao?: RotaDocumentada['permissao'],
  metodo: RotaDocumentada['metodo'] = 'get',
): RotaDocumentada {
  return rotaDoModulo({ caminho, metodo, ...(permissao === undefined ? {} : { permissao }) });
}

interface RotaDeTeste {
  readonly caminho: string;
  readonly permissao?: RotaDocumentada['permissao'];
  readonly modulo?: RotaDocumentada['modulo'];
  readonly metodo?: RotaDocumentada['metodo'];
  readonly acesso?: RotaDocumentada['acesso'];
}

function rotaDoModulo({
  caminho,
  permissao,
  modulo,
  metodo = 'get',
  acesso = 'sessao',
}: RotaDeTeste): RotaDocumentada {
  return {
    metodo,
    caminho,
    operacao: `teste${caminho.replace(/\//g, '.')}`,
    tag: 'Teste',
    resumo: 'Teste',
    acesso,
    resposta: z.object({}),
    erros: [],
    ...(permissao === undefined ? {} : { permissao }),
    ...(modulo === undefined ? {} : { modulo }),
  };
}

/** App de teste: cada rota com uma cadeia; `router.use` antes conta para as rotas seguintes. */
function appDeTeste(): express.Express {
  return comRegistroDeMontagem(() => {
    const titulos = Router()
      .get('/certa', contextoOrg(leitor), exigir('titulos.ver'), vazio)
      .get('/sem-exigir', contextoOrg(leitor), vazio)
      .get('/outra-permissao', contextoOrg(leitor), exigir('titulos.criar'), vazio)
      .get('/sem-permissao-com-exigir', contextoOrg(leitor), exigir('titulos.ver'), vazio)
      .get('/livre', vazio);
    const grupo = Router()
      .get('/consolidado', contextoGrupo(leitor), vazio)
      .get('/sem-contexto', contextoOrg(leitor), vazio);
    const herdada = Router().use(contextoOrg(leitor), exigir('dre.ver')).get('/dre', vazio);
    const idem = idempotencia(new ArmazemDeIdempotenciaEmMemoria());
    const ordem = Router()
      .post('/certa', contextoOrg(leitor), exigir('titulos.criar'), idem, vazio)
      .post('/exigir-antes', exigir('titulos.criar'), contextoOrg(leitor), idem, vazio)
      .post('/idempotencia-antes', contextoOrg(leitor), idem, exigir('titulos.criar'), vazio)
      .post('/sem-handler-no-fim', contextoOrg(leitor), vazio, exigir('titulos.criar'));
    const modulos = Router()
      .get('/certa', contextoOrg(leitor), exigirModulo('bancario'), exigir('bancario.movimentar'), vazio)
      .get('/outro', contextoOrg(leitor), exigirModulo('dre'), exigir('bancario.movimentar'), vazio)
      .get(
        '/dois',
        contextoOrg(leitor),
        exigirModulo('dre'),
        exigirModulo('bancario'),
        exigir('bancario.movimentar'),
        vazio,
      )
      .get(
        '/modulo-antes',
        exigirModulo('bancario'),
        contextoOrg(leitor),
        exigir('bancario.movimentar'),
        vazio,
      )
      .get(
        '/modulo-depois',
        contextoOrg(leitor),
        exigir('bancario.movimentar'),
        exigirModulo('bancario'),
        vazio,
      )
      .get('/sempre-ativo', contextoOrg(leitor), exigirModulo('nucleo'), exigir('cadastros.ver'), vazio)
      .get('/so-contexto', contextoOrg(leitor), exigir('cadastros.ver'), vazio);
    const soAdmin = exigirAdminPlataforma(leitorDeAdmin);
    const admin = [soAdmin, exigirSegundoFator(leitorDe2fa)];
    const plataforma = Router()
      .get('/certa', ...admin, vazio)
      .post('/certa', ...admin, idem, vazio)
      .get('/sem-admin', vazio)
      .get('/sem-2fa', soAdmin, vazio)
      .post('/2fa-depois-da-idempotencia', soAdmin, idem, exigirSegundoFator(leitorDe2fa), vazio)
      .get('/com-exigir', ...admin, exigir('titulos.ver'), vazio)
      .get('/com-modulo', ...admin, exigirModulo('dre'), vazio)
      .get('/so-contexto-org', contextoOrg(leitor), vazio);
    return express().use(
      PREFIXO,
      Router()
        .use('/plataforma', plataforma)
        .use('/titulos', titulos)
        .use('/grupo', grupo)
        .use('/herdada', herdada)
        .use('/ordem', ordem)
        .use('/modulos', modulos),
    );
  });
}

describe('Catálogo de permissões × cadeia do Express (S1.5)', () => {
  it('nas rotas reais, cada permissao declarada tem a conferência na cadeia, e só elas', () => {
    const app = comRegistroDeMontagem(() => new App(montarContainer(env)).montar());
    expect(violacoesDePermissao(app, ROTAS_DOCUMENTADAS, PREFIXO)).toEqual([]);
  });

  it('a regra passa nas rotas que a cumprem (empresa, grupo, herdada de router.use, livre)', () => {
    const certas = [
      rota('/titulos/certa', 'titulos.ver'),
      rota('/titulos/livre'),
      rotaDoModulo({ caminho: '/grupo/consolidado', permissao: 'grupo.consolidado.ver', modulo: 'grupos' }),
      rota('/herdada/dre', 'dre.ver'),
    ];
    expect(violacoesDePermissao(appDeTeste(), certas, PREFIXO)).toEqual([]);
  });

  it('falha quando a rota declara permissão de empresa e a cadeia não tem o exigir', () => {
    const violacoes = violacoesDePermissao(
      appDeTeste(),
      [rota('/titulos/sem-exigir', 'titulos.ver')],
      PREFIXO,
    );
    expect(violacoes).toEqual([expect.stringContaining("falta exigir('titulos.ver')")]);
  });

  it('falha quando o exigir confere outra permissão', () => {
    const declarada = [rota('/titulos/outra-permissao', 'titulos.ver')];
    expect(violacoesDePermissao(appDeTeste(), declarada, PREFIXO)).toHaveLength(1);
  });

  it('falha quando a rota não declara permissão mas a cadeia tem exigir', () => {
    const violacoes = violacoesDePermissao(
      appDeTeste(),
      [rota('/titulos/sem-permissao-com-exigir')],
      PREFIXO,
    );
    expect(violacoesDePermissao(appDeTeste(), [rota('/grupo/consolidado')], PREFIXO)).toHaveLength(1);
    expect(violacoes).toEqual([expect.stringContaining('sem declarar permissao')]);
  });

  it('falha quando a rota declara permissão de grupo e não tem contextoGrupo', () => {
    const violacoes = violacoesDePermissao(
      appDeTeste(),
      [rota('/grupo/sem-contexto', 'grupo.consolidado.ver')],
      PREFIXO,
    );
    expect(violacoes).toEqual([expect.stringContaining('permissão de grupo sem contextoGrupo')]);
  });

  it('a cadeia inclui os middlewares de router.use anteriores e os da própria rota, na ordem', () => {
    const dre = rotasComCadeia(appDeTeste()).find((r) => r.caminho === `${PREFIXO}/herdada/dre`);
    expect(dre?.cadeia).toHaveLength(3);
    expect(dre?.cadeia.at(-1)).toBe(vazio);
  });

  it('ordem contexto → exigir → idempotencia → handler passa', () => {
    expect(
      violacoesDePermissao(appDeTeste(), [rota('/ordem/certa', 'titulos.criar', 'post')], PREFIXO),
    ).toEqual([]);
  });

  it.each([
    ['exigir antes do contexto', '/ordem/exigir-antes', /ordem errada: exigir → contexto → idempotencia/],
    [
      'idempotencia antes do exigir',
      '/ordem/idempotencia-antes',
      /ordem errada: contexto → idempotencia → exigir/,
    ],
    ['middleware depois do handler', '/ordem/sem-handler-no-fim', /termina em exigir/],
  ] as const)('falha com %s', (_caso, caminho, mensagem) => {
    const violacoes = violacoesDePermissao(appDeTeste(), [rota(caminho, 'titulos.criar', 'post')], PREFIXO);
    expect(violacoes).toHaveLength(1);
    expect(violacoes[0]).toMatch(mensagem);
  });

  it('grupo.intragrupo.operar ainda não tem conferência: qualquer cadeia é violação (até a S9)', () => {
    const violacoes = violacoesDePermissao(
      appDeTeste(),
      [rota('/grupo/consolidado', 'grupo.intragrupo.operar')],
      PREFIXO,
    );
    expect(violacoes).toEqual([expect.stringContaining('sem conferência definida (S9)')]);
  });
});

describe('Módulo declarado × exigirModulo na cadeia (S2.2)', () => {
  const doModulo = (caminho: string, modulo?: RotaDocumentada['modulo']): RotaDocumentada =>
    rotaDoModulo({
      caminho: `/modulos${caminho}`,
      permissao:
        caminho === '/sempre-ativo' || caminho === '/so-contexto' ? 'cadastros.ver' : 'bancario.movimentar',
      ...(modulo === undefined ? {} : { modulo }),
    });

  it('passa: exigirModulo do módulo declarado entre o contexto e o exigir', () => {
    expect(violacoesDePermissao(appDeTeste(), [doModulo('/certa', 'bancario')], PREFIXO)).toEqual([]);
  });

  it('passa: módulo sempre ativo declarado sem exigirModulo (ex.: nucleo)', () => {
    expect(violacoesDePermissao(appDeTeste(), [doModulo('/so-contexto', 'nucleo')], PREFIXO)).toEqual([]);
  });

  it('passa: contextoGrupo vale como a conferência do módulo grupos', () => {
    const consolidado = rotaDoModulo({
      caminho: '/grupo/consolidado',
      permissao: 'grupo.consolidado.ver',
      modulo: 'grupos',
    });
    expect(violacoesDePermissao(appDeTeste(), [consolidado], PREFIXO)).toEqual([]);
  });

  it('falha: módulo fora dos sempre ativos sem exigirModulo na cadeia', () => {
    const violacoes = violacoesDePermissao(appDeTeste(), [doModulo('/so-contexto', 'fiscal')], PREFIXO);
    expect(violacoes).toEqual([expect.stringContaining("falta exigirModulo('fiscal')")]);
  });

  it('falha: exigirModulo de outro módulo', () => {
    const violacoes = violacoesDePermissao(appDeTeste(), [doModulo('/outro', 'bancario')], PREFIXO);
    expect(violacoes).toEqual([expect.stringContaining("falta exigirModulo('bancario')")]);
  });

  it('falha: confere o declarado e mais outro', () => {
    const violacoes = violacoesDePermissao(appDeTeste(), [doModulo('/dois', 'bancario')], PREFIXO);
    expect(violacoes).toEqual([expect.stringContaining('confere também o módulo dre')]);
  });

  it('falha: exigirModulo sem modulo declarado, ou com módulo sempre ativo', () => {
    const sem = violacoesDePermissao(appDeTeste(), [doModulo('/certa')], PREFIXO);
    expect(sem).toEqual([expect.stringContaining('sem declarar modulo')]);
    const sempre = violacoesDePermissao(appDeTeste(), [doModulo('/sempre-ativo', 'nucleo')], PREFIXO);
    expect(sempre).toEqual([expect.stringContaining('sem declarar modulo')]);
  });

  it('falha: consolidado (contextoGrupo) sem declarar o módulo grupos', () => {
    const consolidado = rota('/grupo/consolidado', 'grupo.consolidado.ver');
    expect(violacoesDePermissao(appDeTeste(), [consolidado], PREFIXO)).toEqual([
      expect.stringContaining('sem declarar modulo'),
    ]);
  });

  it.each([
    ['exigirModulo antes do contexto', '/modulo-antes', /ordem errada: modulo → contexto → exigir/],
    ['exigirModulo depois do exigir', '/modulo-depois', /ordem errada: contexto → exigir → modulo/],
  ] as const)('falha com %s', (_caso, caminho, mensagem) => {
    const violacoes = violacoesDePermissao(appDeTeste(), [doModulo(caminho, 'bancario')], PREFIXO);
    expect(violacoes).toHaveLength(1);
    expect(violacoes[0]).toMatch(mensagem);
  });
});

describe('Rotas admin_plataforma × exigirAdminPlataforma na cadeia (S2.3)', () => {
  const daPlataforma = (
    caminho: string,
    extra: Omit<RotaDeTeste, 'caminho' | 'acesso'> = {},
  ): RotaDocumentada =>
    rotaDoModulo({ caminho: `/plataforma${caminho}`, acesso: 'admin_plataforma', ...extra });

  it('nas rotas reais, toda rota admin_plataforma tem exigirAdminPlataforma e nenhuma permissão ou módulo', () => {
    const doAdmin = ROTAS_DOCUMENTADAS.filter((r) => r.acesso === 'admin_plataforma');
    expect(doAdmin.length).toBeGreaterThan(0);
    for (const r of doAdmin) {
      expect(r.permissao, r.operacao).toBeUndefined();
      expect(r.modulo, r.operacao).toBeUndefined();
    }
    const app = comRegistroDeMontagem(() => new App(montarContainer(env)).montar());
    expect(violacoesDePermissao(app, doAdmin, PREFIXO)).toEqual([]);
  });

  it('passa: exigirAdminPlataforma na leitura e antes da idempotência na escrita', () => {
    const certas = [daPlataforma('/certa'), daPlataforma('/certa', { metodo: 'post' })];
    expect(violacoesDePermissao(appDeTeste(), certas, PREFIXO)).toEqual([]);
  });

  it('falha: rota admin_plataforma sem exigirAdminPlataforma (livre ou só com contextoOrg)', () => {
    const violacoes = violacoesDePermissao(
      appDeTeste(),
      [daPlataforma('/sem-admin'), daPlataforma('/so-contexto-org')],
      PREFIXO,
    );
    expect(violacoes).toEqual([
      expect.stringContaining('sem exigirAdminPlataforma'),
      expect.stringContaining('sem exigirAdminPlataforma'),
    ]);
  });

  it('falha: rota admin_plataforma sem exigirSegundoFator logo depois do admin (S2.4a)', () => {
    const violacoes = violacoesDePermissao(
      appDeTeste(),
      [daPlataforma('/sem-2fa'), daPlataforma('/2fa-depois-da-idempotencia', { metodo: 'post' })],
      PREFIXO,
    );
    expect(violacoes).toEqual([
      expect.stringContaining('sem exigirSegundoFator'),
      expect.stringContaining('sem exigirSegundoFator'),
    ]);
  });

  it('falha: rota admin_plataforma que declara permissão de empresa (x-permissao)', () => {
    const violacoes = violacoesDePermissao(
      appDeTeste(),
      [daPlataforma('/com-exigir', { permissao: 'titulos.ver' })],
      PREFIXO,
    );
    expect(violacoes).toEqual([expect.stringContaining('admin_plataforma com permissao titulos.ver')]);
  });

  it('falha: rota admin_plataforma que declara módulo (x-modulo)', () => {
    const violacoes = violacoesDePermissao(
      appDeTeste(),
      [daPlataforma('/com-modulo', { modulo: 'dre' })],
      PREFIXO,
    );
    expect(violacoes).toEqual([expect.stringContaining('admin_plataforma com modulo dre')]);
  });

  it('falha: exigirAdminPlataforma sem declarar permissão ainda confere o exigir da cadeia', () => {
    const violacoes = violacoesDePermissao(appDeTeste(), [daPlataforma('/com-exigir')], PREFIXO);
    expect(violacoes).toEqual([expect.stringContaining('sem declarar permissao')]);
  });

  it('falha: rota de sessão comum com exigirAdminPlataforma na cadeia', () => {
    const violacoes = violacoesDePermissao(appDeTeste(), [rota('/plataforma/certa')], PREFIXO);
    expect(violacoes).toEqual([expect.stringContaining('exigirAdminPlataforma na cadeia de rota sessao')]);
  });
});
