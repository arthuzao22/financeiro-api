// S1.5 · middlewares de acesso no Postgres real (docs/04 P06): a cadeia real
// `autenticar → csrf → contextoOrg/contextoGrupo → exigirModulo → exigir`, montada a partir do
// container, em rotas que só existem neste teste (nenhuma rota de produção nova). S2.2 (P08, D34):
// os contextos leem os módulos da assinatura vigente; sem ela, só os sempre ativos.
import cookieParser from 'cookie-parser';
import express, { type RequestHandler, Router } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { App } from '../../app.js';
import { Env } from '../../config/env.js';
import { type Container, montarContainer } from '../../container.js';
import type { Papel, PermissaoDaEmpresa } from '../../domain/permissoes/catalogo.js';
import type { Modulo } from '../../domain/permissoes/modulos.js';
import {
  assinar,
  banco,
  criarEmpresa,
  criarGrupo,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  type OpcoesVinculo,
  SEGREDO_COOKIE,
  type SessaoWeb,
  sessaoAtualDo,
  suspenderVinculo,
  vincular,
  vincularAoGrupo,
} from '../../modules/auth/__tests__/cenario-de-auth.js';
import { tratarErros } from '../erros.js';
import { requestId } from '../request-id.js';

const containers: Container[] = [];

afterAll(async () => {
  await Promise.all(containers.splice(0).map(async (c) => c.banco.encerrar()));
  await encerrarTudo();
});

const PERMISSOES_REPRESENTATIVAS: readonly PermissaoDaEmpresa[] = [
  'equipe.gerenciar',
  'baixas.registrar',
  'titulos.aprovar',
  'titulos.criar',
  'auditoria.ver',
];

/**
 * Módulo fora dos sempre ativos de cada permissão representativa: a rota de teste monta o
 * `exigirModulo` dele, como a rota de produção montará.
 */
const MODULO_DA_ROTA: Partial<Record<PermissaoDaEmpresa, Modulo>> = { 'titulos.aprovar': 'aprovacoes' };

/** Papel × permissões representativas que ele tem (docs/02 §6.1). */
const MATRIZ: readonly (readonly [Papel, readonly PermissaoDaEmpresa[]])[] = [
  ['admin_empresa', PERMISSOES_REPRESENTATIVAS],
  ['financeiro', ['baixas.registrar', 'titulos.criar']],
  ['aprovador', ['titulos.aprovar']],
  ['operador', ['titulos.criar']],
  ['leitura', ['auditoria.ver']],
];

interface Apps {
  /** App real (login). */
  readonly real: express.Express;
  /** Rotas só do teste, com a cadeia real do mesmo container. */
  readonly teste: express.Express;
  readonly container: Container;
}

const ok: RequestHandler = (req, res) => {
  res.json({ papel: req.ator?.papel ?? null, grupoId: req.grupoId ?? null });
};

function novasApps(): Apps {
  const container = montarContainer(
    Env.carregar({
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      LOG_LEVEL: 'silent',
      COOKIE_SEGREDO: SEGREDO_COOKIE,
      LIMITE_REQUISICOES_POR_MINUTO: '10000',
    }),
  );
  containers.push(container);
  const m = container.middlewares;
  const rotas = Router();
  for (const permissao of PERMISSOES_REPRESENTATIVAS) {
    const modulo = MODULO_DA_ROTA[permissao];
    const doModulo = modulo === undefined ? [] : [m.exigirModulo(modulo)];
    rotas.get(
      `/empresa/${permissao}`,
      m.autenticar,
      m.csrf,
      m.contextoOrg,
      ...doModulo,
      m.exigir(permissao),
      ok,
    );
  }
  rotas.post('/baixar', m.autenticar, m.csrf, m.contextoOrg, m.exigir('baixas.registrar'), ok);
  rotas.get('/consolidado', m.autenticar, m.csrf, m.contextoGrupo, ok);
  const teste = express()
    .use(requestId())
    .use(express.json())
    .use(cookieParser())
    .use('/teste', rotas)
    .use(tratarErros(container.rastreador));
  return { real: new App(container).montar(), teste, container };
}

async function usuarioNaEmpresa(
  opcoes: OpcoesVinculo = {},
  grupoId?: string,
): Promise<{ usuarioId: string; email: string; empresa: string }> {
  const usuario = await criarUsuario();
  const empresa = await criarEmpresa(grupoId === undefined ? {} : { grupoId });
  await vincular(empresa, usuario.id, opcoes);
  return { usuarioId: usuario.id, email: usuario.email, empresa };
}

/** Assinatura vigente da empresa com os módulos dados (RN-23). */
async function assinarEmpresa(organizacaoId: string, modulos: readonly Modulo[]): Promise<void> {
  await assinar({ organizacaoId }, { modulos });
}

/** Assinatura vigente do grupo com o módulo `grupos` (o consolidado exige, D34). */
async function assinarGrupoComGrupos(grupoId: string): Promise<void> {
  await assinar({ grupoId }, { modulos: ['grupos'] });
}

async function ler(app: express.Express, sessao: SessaoWeb, caminho: string): Promise<Response> {
  return request(app).get(`/teste${caminho}`).set('Cookie', `sid=${sessao.sid}`);
}

function esperarSemPermissao(resposta: Response, permissao: string): void {
  expect(resposta.status).toBe(403);
  expect(erroDe(resposta)).toMatchObject({ codigo: 'sem_permissao', detalhes: { permissao } });
}

describe('exigir: papel × permissão (cadeia real, Postgres)', () => {
  it.each(MATRIZ)('papel %s (empresa com aprovacoes no plano)', async (papel, permitidas) => {
    const apps = novasApps();
    const { email, empresa } = await usuarioNaEmpresa({ papel });
    await assinarEmpresa(empresa, ['aprovacoes']);
    const sessao = await entrar(apps.real, email);
    for (const permissao of PERMISSOES_REPRESENTATIVAS) {
      const resposta = await ler(apps.teste, sessao, `/empresa/${permissao}`);
      if (permitidas.includes(permissao)) {
        expect(resposta.status, `${papel} ${permissao}`).toBe(200);
        expect(resposta.body).toEqual({ papel, grupoId: null });
        continue;
      }
      esperarSemPermissao(resposta, permissao);
    }
  });

  it.each(MATRIZ)(
    'D34: papel %s sem assinatura → titulos.aprovar dá 403 modulo_inativo; os sempre ativos seguem',
    async (papel, permitidas) => {
      const apps = novasApps();
      const { email } = await usuarioNaEmpresa({ papel });
      const sessao = await entrar(apps.real, email);
      for (const permissao of PERMISSOES_REPRESENTATIVAS) {
        const resposta = await ler(apps.teste, sessao, `/empresa/${permissao}`);
        if (permissao === 'titulos.aprovar') {
          expect(resposta.status, `${papel} ${permissao}`).toBe(403);
          expect(erroDe(resposta)).toMatchObject({
            codigo: 'modulo_inativo',
            detalhes: { modulo: 'aprovacoes' },
          });
          continue;
        }
        if (permitidas.includes(permissao)) {
          expect(resposta.status, `${papel} ${permissao}`).toBe(200);
          continue;
        }
        esperarSemPermissao(resposta, permissao);
      }
    },
  );

  it('permissão extra gravada no vínculo passa (operador + baixas.registrar)', async () => {
    const apps = novasApps();
    const { email } = await usuarioNaEmpresa({ papel: 'operador', extras: ['baixas.registrar'] });
    const sessao = await entrar(apps.real, email);
    expect((await ler(apps.teste, sessao, '/empresa/baixas.registrar')).status).toBe(200);
  });

  it('permissão negada gravada no vínculo → 403 sem_permissao (financeiro sem baixas.registrar)', async () => {
    const apps = novasApps();
    const { email } = await usuarioNaEmpresa({ papel: 'financeiro', negadas: ['baixas.registrar'] });
    const sessao = await entrar(apps.real, email);
    esperarSemPermissao(await ler(apps.teste, sessao, '/empresa/baixas.registrar'), 'baixas.registrar');
    expect((await ler(apps.teste, sessao, '/empresa/titulos.criar')).status).toBe(200);
  });

  it('mutação passa pelo csrf antes do contextoOrg: sem X-CSRF-Token → 403 csrf_invalido; com ele → 200', async () => {
    const apps = novasApps();
    const { email } = await usuarioNaEmpresa();
    const sessao = await entrar(apps.real, email);
    const semToken = await request(apps.teste)
      .post('/teste/baixar')
      .set('Cookie', `sid=${sessao.sid}`)
      .send({});
    expect(semToken.status).toBe(403);
    expect(erroDe(semToken).codigo).toBe('csrf_invalido');
    const comToken = await request(apps.teste)
      .post('/teste/baixar')
      .set('Cookie', `sid=${sessao.sid}`)
      .set('X-CSRF-Token', sessao.csrf)
      .send({});
    expect(comToken.status).toBe(200);
  });

  it('sem empresa ativa (usuário sem vínculo) → 403 sem_organizacao_ativa', async () => {
    const apps = novasApps();
    const usuario = await criarUsuario();
    const sessao = await entrar(apps.real, usuario.email);
    const resposta = await ler(apps.teste, sessao, '/empresa/titulos.criar');
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('sem_organizacao_ativa');
  });

  it('sem cookie → 401 nao_autenticado (o autenticar vem antes)', async () => {
    const resposta = await request(novasApps().teste).get('/teste/empresa/titulos.criar');
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('nao_autenticado');
  });
});

describe('vínculo suspenso entre requisições', () => {
  it('→ 401 sessao_invalida com a sessão revogada, nunca 500', async () => {
    const apps = novasApps();
    const { usuarioId, email, empresa } = await usuarioNaEmpresa();
    const sessao = await entrar(apps.real, email);
    expect((await ler(apps.teste, sessao, '/empresa/titulos.criar')).status).toBe(200);

    await suspenderVinculo(empresa, usuarioId);
    const resposta = await ler(apps.teste, sessao, '/empresa/titulos.criar');

    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('sessao_invalida');
    expect((await sessaoAtualDo(usuarioId)).revogadaEm).not.toBeNull();
  });
});

describe('contextoGrupo (RN-16, cadeia real)', () => {
  it('RN-16: com vínculo ativo no grupo ativo (grupo com o módulo grupos) → 200 com o grupoId', async () => {
    const apps = novasApps();
    const { grupoId } = await criarGrupo();
    await assinarGrupoComGrupos(grupoId);
    const { usuarioId, email } = await usuarioNaEmpresa({ papel: 'leitura' }, grupoId);
    await vincularAoGrupo(grupoId, usuarioId);
    const sessao = await entrar(apps.real, email);
    const resposta = await ler(apps.teste, sessao, '/consolidado');
    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ papel: 'leitura', grupoId });
  });

  it('D34: com vínculo de grupo, sem o módulo grupos (sem assinatura) → 403 modulo_inativo', async () => {
    const apps = novasApps();
    const { grupoId } = await criarGrupo();
    const { usuarioId, email } = await usuarioNaEmpresa({ papel: 'leitura' }, grupoId);
    await vincularAoGrupo(grupoId, usuarioId);
    const sessao = await entrar(apps.real, email);
    const resposta = await ler(apps.teste, sessao, '/consolidado');
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta)).toMatchObject({ codigo: 'modulo_inativo', detalhes: { modulo: 'grupos' } });
  });

  it('D34: plano do grupo sem o módulo grupos (só outros) → 403 modulo_inativo', async () => {
    const apps = novasApps();
    const { grupoId } = await criarGrupo();
    await assinar({ grupoId }, { modulos: ['bancario', 'dre'] });
    const { usuarioId, email } = await usuarioNaEmpresa({ papel: 'leitura' }, grupoId);
    await vincularAoGrupo(grupoId, usuarioId);
    const sessao = await entrar(apps.real, email);
    expect(erroDe(await ler(apps.teste, sessao, '/consolidado')).codigo).toBe('modulo_inativo');
  });

  it('D34: sem_vinculo_grupo vem antes de modulo_inativo; modulo_inativo antes de sem_permissao', async () => {
    const apps = novasApps();
    const { grupoId } = await criarGrupo();
    const semVinculo = await usuarioNaEmpresa({ papel: 'admin_empresa' }, grupoId);
    const negada = await usuarioNaEmpresa({}, grupoId);
    await vincularAoGrupo(grupoId, negada.usuarioId, { negadas: ['grupo.consolidado.ver'] });
    const primeira = await ler(apps.teste, await entrar(apps.real, semVinculo.email), '/consolidado');
    expect(erroDe(primeira).codigo).toBe('sem_vinculo_grupo');
    const segunda = await ler(apps.teste, await entrar(apps.real, negada.email), '/consolidado');
    expect(erroDe(segunda).codigo).toBe('modulo_inativo');
  });

  it('RN-16: empresa de grupo, sem vínculo de grupo → 403 sem_vinculo_grupo', async () => {
    const apps = novasApps();
    const { grupoId } = await criarGrupo();
    const { email } = await usuarioNaEmpresa({ papel: 'admin_empresa' }, grupoId);
    const sessao = await entrar(apps.real, email);
    const resposta = await ler(apps.teste, sessao, '/consolidado');
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('sem_vinculo_grupo');
  });

  it('RN-16: vínculo de grupo suspenso → 403 sem_vinculo_grupo', async () => {
    const apps = novasApps();
    const { grupoId } = await criarGrupo();
    const { usuarioId, email } = await usuarioNaEmpresa({}, grupoId);
    await vincularAoGrupo(grupoId, usuarioId, { status: 'suspenso' });
    const sessao = await entrar(apps.real, email);
    const resposta = await ler(apps.teste, sessao, '/consolidado');
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('sem_vinculo_grupo');
  });

  it('RN-16: grupo inativo → 403 sem_vinculo_grupo', async () => {
    const apps = novasApps();
    const { grupoId } = await criarGrupo();
    const { usuarioId, email } = await usuarioNaEmpresa({}, grupoId);
    await vincularAoGrupo(grupoId, usuarioId);
    await banco.comSistema(
      async (tx) =>
        tx.$executeRaw`update grupos_economicos set status = 'inativo' where id = ${grupoId}::uuid`,
    );
    const sessao = await entrar(apps.real, email);
    const resposta = await ler(apps.teste, sessao, '/consolidado');
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('sem_vinculo_grupo');
  });

  it('RN-16: grupo.consolidado.ver negada no vínculo de grupo → 403 sem_permissao', async () => {
    const apps = novasApps();
    const { grupoId } = await criarGrupo();
    const { usuarioId, email } = await usuarioNaEmpresa({}, grupoId);
    await vincularAoGrupo(grupoId, usuarioId, { negadas: ['grupo.consolidado.ver'] });
    await assinarGrupoComGrupos(grupoId);
    const sessao = await entrar(apps.real, email);
    esperarSemPermissao(await ler(apps.teste, sessao, '/consolidado'), 'grupo.consolidado.ver');
  });

  it('gestor de grupo sem a permissão de empresa → 403 sem_permissao no exigir', async () => {
    const apps = novasApps();
    const { grupoId } = await criarGrupo();
    const { usuarioId, email } = await usuarioNaEmpresa({ papel: 'leitura' }, grupoId);
    await vincularAoGrupo(grupoId, usuarioId);
    const sessao = await entrar(apps.real, email);
    esperarSemPermissao(await ler(apps.teste, sessao, '/empresa/baixas.registrar'), 'baixas.registrar');
  });
});

describe('transações por requisição autenticada', () => {
  it('autenticar → csrf → contextoOrg → exigir abre exatamente 3 transações (sessão, vínculo, módulos)', async () => {
    const apps = novasApps();
    const { usuarioId, email } = await usuarioNaEmpresa();
    const sessao = await entrar(apps.real, email);
    // Força o registro de uso (UPDATE de ultimo_uso_em) dentro da 2ª transação.
    const { id } = await sessaoAtualDo(usuarioId);
    await banco.comSistema(
      async (tx) =>
        tx.$executeRaw`update sessoes set ultimo_uso_em = now() - interval '1 hour' where id = ${id}::uuid`,
    );
    const espiao = vi.spyOn(apps.container.banco, 'comContexto');

    const resposta = await ler(apps.teste, sessao, '/empresa/titulos.criar');

    expect(resposta.status).toBe(200);
    expect(espiao).toHaveBeenCalledTimes(3);
    espiao.mockRestore();
  });

  it('contextoGrupo também fica em 3 transações', async () => {
    const apps = novasApps();
    const { grupoId } = await criarGrupo();
    await assinarGrupoComGrupos(grupoId);
    const { usuarioId, email } = await usuarioNaEmpresa({}, grupoId);
    await vincularAoGrupo(grupoId, usuarioId);
    const sessao = await entrar(apps.real, email);
    const espiao = vi.spyOn(apps.container.banco, 'comContexto');

    expect((await ler(apps.teste, sessao, '/consolidado')).status).toBe(200);
    expect(espiao).toHaveBeenCalledTimes(3);
    espiao.mockRestore();
  });
});
