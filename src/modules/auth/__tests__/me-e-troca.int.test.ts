// S1.3 · GET /auth/me e POST /auth/trocar-organizacao (docs/04 P06): permissões do papel com
// extras e negadas, grupo só com vínculo de grupo (RN-16), vínculos só ativos, troca só para
// empresa ativa com vínculo ativo (senão 404 igual para todos os casos) e auditoria. S2.2 (D34):
// as permissões saem filtradas pelos módulos da assinatura vigente; sem ela, só os sempre ativos.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PERMISSOES_POR_PAPEL } from '../../../domain/permissoes/catalogo.js';
import { MODULOS_SEMPRE_ATIVOS, type Modulo } from '../../../domain/permissoes/modulos.js';
import { MeSchema } from '../openapi/auth.respostas.js';
import {
  assinar,
  auditoriasDo,
  criarEmpresa,
  criarGrupo,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  erroSemRequestId,
  lerMe,
  MeResposta,
  novaApp,
  PREFIXO,
  sessaoAtualDo,
  trocar,
  vincular,
  vincularAoGrupo,
} from './cenario-de-auth.js';

afterAll(encerrarTudo);

const RespostaDaTroca = z.object({ dados: MeSchema.strict() });

/** Os módulos de leitura gerencial (fluxo.ver, dre.ver, dashboard.ver) e o consolidado. */
const GERENCIAIS_E_GRUPOS: readonly Modulo[] = ['fluxo_de_caixa', 'dre', 'grupos'];

describe('GET /auth/me', () => {
  it('D34: sem assinatura, permissões = papel + extras − negadas dos sempre ativos; módulos = os sempre ativos', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const empresa = await criarEmpresa({ nome: 'Loja' });
    await vincular(empresa, usuario.id, {
      papel: 'operador',
      extras: ['baixas.registrar'],
      negadas: ['titulos.editar'],
    });
    const sessao = await entrar(app, usuario.email);

    const { dados } = MeResposta.parse((await lerMe(app, sessao.sid)).body);

    expect(dados.organizacaoAtiva).toEqual({
      organizacaoId: empresa,
      nome: 'Loja',
      papel: 'operador',
      grupoId: null,
      permissoes: ['cadastros.ver', 'titulos.ver', 'titulos.criar', 'baixas.registrar'],
      modulos: [...MODULOS_SEMPRE_ATIVOS],
    });
    expect(dados.grupos).toEqual([]);
  });

  it('vínculos: só os ativos em empresa ativa (sem convite, suspenso, empresa suspensa ou pendente)', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const ativa = await criarEmpresa();
    await vincular(ativa, usuario.id);
    const convite = await criarEmpresa();
    await vincular(convite, usuario.id, { status: 'convidado' });
    const suspenso = await criarEmpresa();
    await vincular(suspenso, usuario.id, { status: 'suspenso' });
    const suspensa = await criarEmpresa({ status: 'suspensa' });
    await vincular(suspensa, usuario.id);
    const pendente = await criarEmpresa({ status: 'pendente' });
    await vincular(pendente, usuario.id);
    const sessao = await entrar(app, usuario.email);

    const { dados } = MeResposta.parse((await lerMe(app, sessao.sid)).body);

    expect(dados.vinculos.map((v) => v.organizacaoId)).toEqual([ativa]);
  });

  it('RN-16: gestor ativo do grupo recebe o grupo e as permissões de grupo na empresa do grupo', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const grupo = await criarGrupo();
    await assinar({ grupoId: grupo.grupoId }, { modulos: GERENCIAIS_E_GRUPOS });
    await vincular(grupo.titularId, usuario.id, { papel: 'leitura' });
    await vincularAoGrupo(grupo.grupoId, usuario.id, { negadas: ['grupo.intragrupo.operar'] });
    const sessao = await entrar(app, usuario.email);

    const { dados } = MeResposta.parse((await lerMe(app, sessao.sid)).body);

    expect(dados.grupos).toEqual([{ grupoId: grupo.grupoId, nome: grupo.nome, papel: 'gestor_grupo' }]);
    expect(dados.organizacaoAtiva?.grupoId).toBe(grupo.grupoId);
    expect(dados.organizacaoAtiva?.permissoes).toEqual([
      ...PERMISSOES_POR_PAPEL.leitura,
      'grupo.consolidado.ver',
    ]);
  });

  it('RN-16: ser usuário de empresa do grupo sem vínculo de grupo (ou com vínculo suspenso) não dá grupo', async () => {
    const app = novaApp();
    const semVinculo = await criarUsuario();
    const suspenso = await criarUsuario();
    const grupo = await criarGrupo();
    // Com o módulo grupos ativo: o que falta é o vínculo de grupo.
    await assinar({ grupoId: grupo.grupoId }, { modulos: GERENCIAIS_E_GRUPOS });
    await vincular(grupo.titularId, semVinculo.id, { papel: 'leitura' });
    await vincular(grupo.titularId, suspenso.id, { papel: 'leitura' });
    await vincularAoGrupo(grupo.grupoId, suspenso.id, { status: 'suspenso' });

    for (const usuario of [semVinculo, suspenso]) {
      const sessao = await entrar(app, usuario.email);
      const { dados } = MeResposta.parse((await lerMe(app, sessao.sid)).body);
      expect(dados.grupos).toEqual([]);
      expect(dados.organizacaoAtiva?.permissoes).toEqual([...PERMISSOES_POR_PAPEL.leitura]);
    }
  });

  it('D34: gestor de grupo sem o módulo grupos não recebe grupo.consolidado.ver (o grupo segue listado)', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const grupo = await criarGrupo();
    await vincular(grupo.titularId, usuario.id, { papel: 'leitura' });
    await vincularAoGrupo(grupo.grupoId, usuario.id);
    const sessao = await entrar(app, usuario.email);

    const { dados } = MeResposta.parse((await lerMe(app, sessao.sid)).body);

    expect(dados.grupos).toHaveLength(1);
    expect(dados.organizacaoAtiva?.modulos).toEqual([...MODULOS_SEMPRE_ATIVOS]);
    expect(dados.organizacaoAtiva?.permissoes).toEqual([
      'cadastros.ver',
      'titulos.ver',
      'relatorios.ver',
      'relatorios.exportar',
      'auditoria.ver',
    ]);
  });

  it('o DTO não traz campo sensível', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const sessao = await entrar(app, usuario.email);
    const json = JSON.stringify((await lerMe(app, sessao.sid)).body);
    for (const proibido of ['senha', 'Hash', 'falhas', 'bloqueado', 'permissoesExtra', 'permissoesNegadas']) {
      expect(json).not.toContain(proibido);
    }
  });
});

describe('POST /auth/trocar-organizacao', () => {
  async function usuarioComDuasEmpresas(): Promise<{
    usuarioId: string;
    email: string;
    a: string;
    b: string;
  }> {
    const usuario = await criarUsuario();
    const a = await criarEmpresa({ nome: 'Empresa A' });
    await vincular(a, usuario.id, { papel: 'operador' });
    const b = await criarEmpresa({ nome: 'Empresa B' });
    await assinar({ organizacaoId: b }, { modulos: ['aprovacoes', 'fluxo_de_caixa', 'dre'] });
    await vincular(b, usuario.id, { papel: 'aprovador', negadas: ['relatorios.exportar'] });
    return { usuarioId: usuario.id, email: usuario.email, a, b };
  }

  it('troca válida → 200 com as permissões do novo papel, sessão atualizada e auditoria antes/depois', async () => {
    const app = novaApp();
    const { usuarioId, email, a, b } = await usuarioComDuasEmpresas();
    const sessao = await entrar(app, email);
    expect(sessao.me.organizacaoAtiva?.organizacaoId).toBe(a);

    const resposta = await trocar(app, sessao, b);

    expect(resposta.status).toBe(200);
    expect(resposta.headers['cache-control']).toBe('no-store');
    const { dados } = RespostaDaTroca.parse(resposta.body);
    expect(dados.organizacaoAtiva).toMatchObject({ organizacaoId: b, nome: 'Empresa B', papel: 'aprovador' });
    expect(dados.organizacaoAtiva?.permissoes).toEqual(
      PERMISSOES_POR_PAPEL.aprovador.filter((p) => p !== 'relatorios.exportar'),
    );
    expect(dados.organizacaoAtiva?.modulos).toEqual([
      'nucleo',
      'contas_a_pagar',
      'contas_a_receber',
      'fluxo_de_caixa',
      'dre',
      'aprovacoes',
      'relatorios',
      'auditoria',
    ]);
    expect(sessao.me.organizacaoAtiva?.modulos).toEqual([...MODULOS_SEMPRE_ATIVOS]);
    const linha = await sessaoAtualDo(usuarioId);
    expect(linha.organizacaoAtivaId).toBe(b);
    expect(await auditoriasDo(usuarioId, 'auth.trocar_organizacao')).toEqual([
      expect.objectContaining({
        organizacaoId: null,
        entidadeTipo: 'sessao',
        entidadeId: linha.id,
        antes: { organizacaoAtivaId: a },
        depois: { organizacaoAtivaId: b },
      }),
    ]);
    const me = MeResposta.parse((await lerMe(app, sessao.sid)).body).dados;
    expect(me.organizacaoAtiva?.organizacaoId).toBe(b);
    expect(me.csrfToken).toBe(sessao.csrf);
  });

  it('o mesmo token CSRF continua valendo depois da troca e repetir a troca é inofensivo', async () => {
    const app = novaApp();
    const { email, a, b } = await usuarioComDuasEmpresas();
    const sessao = await entrar(app, email);
    expect((await trocar(app, sessao, b)).status).toBe(200);
    expect((await trocar(app, sessao, b)).status).toBe(200);
    expect((await trocar(app, sessao, a)).status).toBe(200);
  });

  it('não exige Idempotency-Key (exceção da lista fechada)', async () => {
    const app = novaApp();
    const { email, b } = await usuarioComDuasEmpresas();
    const sessao = await entrar(app, email);
    const resposta = await trocar(app, sessao, b);
    expect(resposta.status).toBe(200);
    expect(resposta.headers['idempotent-replayed']).toBeUndefined();
  });

  it('sem vínculo, vínculo suspenso ou convidado, empresa suspensa ou pendente → o mesmo 404', async () => {
    const app = novaApp();
    const { usuarioId, email, a } = await usuarioComDuasEmpresas();
    const deOutro = await criarEmpresa();
    const suspenso = await criarEmpresa();
    await vincular(suspenso, usuarioId, { status: 'suspenso' });
    const convite = await criarEmpresa();
    await vincular(convite, usuarioId, { status: 'convidado' });
    const suspensa = await criarEmpresa({ status: 'suspensa' });
    await vincular(suspensa, usuarioId);
    const pendente = await criarEmpresa({ status: 'pendente' });
    await vincular(pendente, usuarioId);
    const sessao = await entrar(app, email);
    const inexistente = '0193b8f0-0000-7000-8000-00000000dead';

    const respostas = [];
    for (const alvo of [deOutro, suspenso, convite, suspensa, pendente, inexistente]) {
      respostas.push(await trocar(app, sessao, alvo));
    }

    const [primeira] = respostas;
    if (primeira === undefined) throw new Error('sem respostas');
    expect(erroDe(primeira).codigo).toBe('nao_encontrado');
    for (const resposta of respostas) {
      expect(resposta.status).toBe(404);
      expect(erroSemRequestId(resposta)).toEqual(erroSemRequestId(primeira));
    }
    expect((await sessaoAtualDo(usuarioId)).organizacaoAtivaId).toBe(a);
    expect(await auditoriasDo(usuarioId, 'auth.trocar_organizacao')).toEqual([]);
  });

  it('400 com campo desconhecido ou id que não é UUID', async () => {
    const app = novaApp();
    const { email, b } = await usuarioComDuasEmpresas();
    const sessao = await entrar(app, email);
    const base = request(app)
      .post(`${PREFIXO}/trocar-organizacao`)
      .set('Cookie', `sid=${sessao.sid}`)
      .set('X-CSRF-Token', sessao.csrf);
    expect((await base.send({ organizacaoId: b, papel: 'admin_empresa' })).status).toBe(400);
    expect((await trocar(app, sessao, 'nao-e-uuid')).status).toBe(400);
  });

  it('sem sessão → 401', async () => {
    const resposta = await request(novaApp())
      .post(`${PREFIXO}/trocar-organizacao`)
      .send({ organizacaoId: '0193b8f0-0000-7000-8000-00000000dead' });
    expect(resposta.status).toBe(401);
  });
});
