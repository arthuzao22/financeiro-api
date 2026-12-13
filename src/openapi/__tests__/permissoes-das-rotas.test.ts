// S1.5 · catálogo de permissões × cadeia do Express (docs/04 P06).
import express, { type RequestHandler, Router } from 'express';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { App } from '../../app.js';
import { Env } from '../../config/env.js';
import { montarContainer } from '../../container.js';
import { contextoGrupo, contextoOrg } from '../../middlewares/contexto-org.js';
import { ArmazemDeIdempotenciaEmMemoria } from '../../infra/idempotencia/__tests__/armazem-de-idempotencia-em-memoria.js';
import { exigir } from '../../middlewares/exigir.js';
import { idempotencia } from '../../middlewares/idempotencia.js';
import type { RotaDocumentada } from '../../shared/http/documentacao.js';
import { ROTAS_DOCUMENTADAS } from '../contrato.js';
import { violacoesDePermissao } from './permissoes-das-rotas.js';
import { comRegistroDeMontagem, rotasComCadeia } from './rotas-do-express.js';

const env = Env.carregar({
  DATABASE_URL: 'postgres://x:y@localhost:5432/z',
  LOG_LEVEL: 'silent',
  COOKIE_SEGREDO: 'segredo-de-teste-com-mais-de-32-caracteres',
});

const PREFIXO = '/api/v1';

const vazio: RequestHandler = (_req, res) => {
  res.end();
};

function rota(
  caminho: string,
  permissao?: RotaDocumentada['permissao'],
  metodo: RotaDocumentada['metodo'] = 'get',
): RotaDocumentada {
  return {
    metodo,
    caminho,
    operacao: `teste${caminho.replace(/\//g, '.')}`,
    tag: 'Teste',
    resumo: 'Teste',
    acesso: 'sessao',
    resposta: z.object({}),
    erros: [],
    ...(permissao === undefined ? {} : { permissao }),
  };
}

/** App de teste: cada rota com uma cadeia; `router.use` antes conta para as rotas seguintes. */
function appDeTeste(): express.Express {
  return comRegistroDeMontagem(() => {
    const titulos = Router()
      .get('/certa', contextoOrg(), exigir('titulos.ver'), vazio)
      .get('/sem-exigir', contextoOrg(), vazio)
      .get('/outra-permissao', contextoOrg(), exigir('titulos.criar'), vazio)
      .get('/sem-permissao-com-exigir', contextoOrg(), exigir('titulos.ver'), vazio)
      .get('/livre', vazio);
    const grupo = Router()
      .get('/consolidado', contextoGrupo(), vazio)
      .get('/sem-contexto', contextoOrg(), vazio);
    const herdada = Router().use(contextoOrg(), exigir('dre.ver')).get('/dre', vazio);
    const idem = idempotencia(new ArmazemDeIdempotenciaEmMemoria());
    const ordem = Router()
      .post('/certa', contextoOrg(), exigir('titulos.criar'), idem, vazio)
      .post('/exigir-antes', exigir('titulos.criar'), contextoOrg(), idem, vazio)
      .post('/idempotencia-antes', contextoOrg(), idem, exigir('titulos.criar'), vazio)
      .post('/sem-handler-no-fim', contextoOrg(), vazio, exigir('titulos.criar'));
    return express().use(
      PREFIXO,
      Router().use('/titulos', titulos).use('/grupo', grupo).use('/herdada', herdada).use('/ordem', ordem),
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
      rota('/grupo/consolidado', 'grupo.consolidado.ver'),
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
