// S1.3 · sessão web (docs/04 P06): autenticar (expirada, revogada, ociosa, hash como cookie),
// CSRF nas mutações, logout com Idempotency-Key e queda da sessão por vínculo ou empresa suspensa.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import {
  auditoriasDo,
  banco,
  cookiesDe,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  lerMe,
  mudarStatusDaEmpresa,
  novaApp,
  PREFIXO,
  sair,
  sessaoAtualDo,
  suspenderVinculo,
  vincular,
} from './cenario-de-auth.js';

afterAll(encerrarTudo);

const HORA = 3_600_000;

async function ajustarSessao(
  sessaoId: string,
  comando: 'expirar' | 'revogar' | 'ociosa' | 'em-uso',
): Promise<void> {
  await banco.comSistema(async (tx) => {
    if (comando === 'expirar') {
      return tx.$executeRaw`update sessoes set expira_em = criada_em + interval '1 millisecond' where id = ${sessaoId}::uuid`;
    }
    if (comando === 'revogar') {
      return tx.$executeRaw`update sessoes set revogada_em = now() where id = ${sessaoId}::uuid`;
    }
    const horas = comando === 'ociosa' ? 13 : 11;
    return tx.$executeRaw`update sessoes set ultimo_uso_em = now() - make_interval(hours => ${horas}) where id = ${sessaoId}::uuid`;
  });
}

async function usuarioComEmpresa(): Promise<{ usuarioId: string; email: string; empresa: string }> {
  const usuario = await criarUsuario();
  const empresa = await criarEmpresa();
  await vincular(empresa, usuario.id);
  return { usuarioId: usuario.id, email: usuario.email, empresa };
}

describe('autenticar: cookie de sessão', () => {
  it('sem cookie → 401 nao_autenticado; cookie vazio também', async () => {
    const app = novaApp();
    const sem = await request(app).get(`${PREFIXO}/me`);
    expect(sem.status).toBe(401);
    expect(erroDe(sem).codigo).toBe('nao_autenticado');
    const vazio = await request(app).get(`${PREFIXO}/me`).set('Cookie', 'sid=');
    expect(erroDe(vazio).codigo).toBe('nao_autenticado');
  });

  it('token desconhecido com formato válido → 401 sessao_invalida', async () => {
    const resposta = await lerMe(novaApp(), 'a'.repeat(43));
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('sessao_invalida');
  });

  it('o hash guardado no banco, usado como cookie → 401 sessao_invalida', async () => {
    const app = novaApp();
    const { usuarioId, email } = await usuarioComEmpresa();
    await entrar(app, email);
    const { tokenHash } = await sessaoAtualDo(usuarioId);
    const resposta = await lerMe(app, tokenHash);
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('sessao_invalida');
  });

  it('sessão válida → 200 com o mesmo csrfToken do login', async () => {
    const app = novaApp();
    const { email } = await usuarioComEmpresa();
    const sessao = await entrar(app, email);
    const resposta = await lerMe(app, sessao.sid);
    expect(resposta.status).toBe(200);
    expect(resposta.body).toMatchObject({ dados: { csrfToken: sessao.csrf } });
  });

  it.each([
    ['expirada', 'expirar'],
    ['revogada', 'revogar'],
    ['ociosa há mais de 12 h', 'ociosa'],
  ] as const)('sessão %s → 401 sessao_invalida', async (_caso, comando) => {
    const app = novaApp();
    const { usuarioId, email } = await usuarioComEmpresa();
    const sessao = await entrar(app, email);
    await ajustarSessao((await sessaoAtualDo(usuarioId)).id, comando);
    const resposta = await lerMe(app, sessao.sid);
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('sessao_invalida');
  });

  it('ociosa há 11 h ainda vale e o uso é registrado (desliza a janela)', async () => {
    const app = novaApp();
    const { usuarioId, email } = await usuarioComEmpresa();
    const sessao = await entrar(app, email);
    await ajustarSessao((await sessaoAtualDo(usuarioId)).id, 'em-uso');

    expect((await lerMe(app, sessao.sid)).status).toBe(200);
    const { ultimoUsoEm } = await sessaoAtualDo(usuarioId);
    expect(Date.now() - ultimoUsoEm.getTime()).toBeLessThan(HORA);
  });

  it('usuário desativado depois do login perde a sessão', async () => {
    const app = novaApp();
    const { usuarioId, email } = await usuarioComEmpresa();
    const sessao = await entrar(app, email);
    await banco.comSistema(async (tx) =>
      tx.usuario.updateMany({ where: { id: usuarioId }, data: { ativo: false } }),
    );
    expect(erroDe(await lerMe(app, sessao.sid)).codigo).toBe('sessao_invalida');
  });

  it('sessão sem empresa ativa (usuário sem vínculo) continua válida', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const sessao = await entrar(app, usuario.email);
    expect((await lerMe(app, sessao.sid)).status).toBe(200);
  });

  it('respostas de /auth levam Cache-Control: no-store, no sucesso e no erro', async () => {
    const app = novaApp();
    const { email } = await usuarioComEmpresa();
    const sessao = await entrar(app, email);
    expect((await lerMe(app, sessao.sid)).headers['cache-control']).toBe('no-store');
    expect((await lerMe(app, 'a'.repeat(43))).headers['cache-control']).toBe('no-store');
    expect((await request(app).get('/api/v1/nada-aqui')).headers['cache-control']).toBe('no-store');
  });
});

describe('vínculo ou empresa suspensa derrubam a sessão (401, nunca 500)', () => {
  it('vínculo suspenso → 401 sessao_invalida e a sessão fica revogada', async () => {
    const app = novaApp();
    const { usuarioId, email, empresa } = await usuarioComEmpresa();
    const sessao = await entrar(app, email);
    await suspenderVinculo(empresa, usuarioId);

    const resposta = await lerMe(app, sessao.sid);
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('sessao_invalida');
    expect((await sessaoAtualDo(usuarioId)).revogadaEm).not.toBeNull();
    expect((await lerMe(app, sessao.sid)).status).toBe(401);
  });

  it('empresa suspensa → 401 sessao_invalida e a sessão fica revogada', async () => {
    const app = novaApp();
    const { usuarioId, email, empresa } = await usuarioComEmpresa();
    const sessao = await entrar(app, email);
    await mudarStatusDaEmpresa(empresa, 'suspensa');

    const resposta = await lerMe(app, sessao.sid);
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('sessao_invalida');
    expect((await sessaoAtualDo(usuarioId)).revogadaEm).not.toBeNull();
  });

  it('vínculo suspenso com sessão que não registra uso (< 5 min) também cai', async () => {
    const app = novaApp();
    const { usuarioId, email, empresa } = await usuarioComEmpresa();
    const sessao = await entrar(app, email);
    expect((await lerMe(app, sessao.sid)).status).toBe(200);
    await suspenderVinculo(empresa, usuarioId);
    expect((await lerMe(app, sessao.sid)).status).toBe(401);
  });
});

describe('CSRF nas mutações com sessão', () => {
  it.each([
    ['ausente', undefined],
    ['errado', 'token-errado'],
  ])('logout com CSRF %s → 403 csrf_invalido e a sessão continua', async (_caso, token) => {
    const app = novaApp();
    const { usuarioId, email } = await usuarioComEmpresa();
    const sessao = await entrar(app, email);
    const pedido = request(app)
      .post(`${PREFIXO}/logout`)
      .set('Cookie', `sid=${sessao.sid}`)
      .set('Idempotency-Key', 'logout-csrf-0001');
    const resposta = await (token === undefined ? pedido : pedido.set('X-CSRF-Token', token)).send({});

    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('csrf_invalido');
    expect((await sessaoAtualDo(usuarioId)).revogadaEm).toBeNull();
    expect((await lerMe(app, sessao.sid)).status).toBe(200);
  });

  it('o CSRF de outra sessão não vale', async () => {
    const app = novaApp();
    const ana = await usuarioComEmpresa();
    const beto = await usuarioComEmpresa();
    const daAna = await entrar(app, ana.email);
    const doBeto = await entrar(app, beto.email);

    const resposta = await sair(app, { ...daAna, csrf: doBeto.csrf }, 'logout-csrf-0002');
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('csrf_invalido');
  });

  it.each([
    ['ausente', undefined],
    ['errado', 'token-errado'],
  ])(
    'trocar-organizacao com CSRF %s → 403 csrf_invalido e a empresa ativa não muda',
    async (_caso, token) => {
      const app = novaApp();
      const { usuarioId, email, empresa } = await usuarioComEmpresa();
      const outra = await criarEmpresa();
      await vincular(outra, usuarioId);
      const sessao = await entrar(app, email);
      const pedido = request(app).post(`${PREFIXO}/trocar-organizacao`).set('Cookie', `sid=${sessao.sid}`);
      const resposta = await (token === undefined ? pedido : pedido.set('X-CSRF-Token', token)).send({
        organizacaoId: outra,
      });

      expect(resposta.status).toBe(403);
      expect(erroDe(resposta).codigo).toBe('csrf_invalido');
      expect((await sessaoAtualDo(usuarioId)).organizacaoAtivaId).toBe(empresa);
    },
  );
});

describe('POST /auth/logout', () => {
  it('revoga a sessão, apaga os cookies e audita auth.logout; o cookie antigo dá 401', async () => {
    const app = novaApp();
    const { usuarioId, email } = await usuarioComEmpresa();
    const sessao = await entrar(app, email);

    const resposta = await sair(app, sessao, 'logout-chave-0001');

    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ dados: { saiu: true } });
    expect(resposta.headers['cache-control']).toBe('no-store');
    const apagados = cookiesDe(resposta);
    expect(apagados.find((c) => c.startsWith('sid=;'))).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(apagados.find((c) => c.startsWith('csrf=;'))).toMatch(/Expires=Thu, 01 Jan 1970/);
    const linha = await sessaoAtualDo(usuarioId);
    expect(linha.revogadaEm).not.toBeNull();
    const auditorias = await auditoriasDo(usuarioId, 'auth.logout');
    expect(auditorias).toEqual([expect.objectContaining({ entidadeId: linha.id, organizacaoId: null })]);

    const depois = await lerMe(app, sessao.sid);
    expect(depois.status).toBe(401);
    expect(erroDe(depois).codigo).toBe('sessao_invalida');
  });

  it('repetir o logout com a mesma chave → 401 sessao_invalida (a sessão já foi revogada), com no-store', async () => {
    const app = novaApp();
    const { usuarioId, email } = await usuarioComEmpresa();
    const sessao = await entrar(app, email);
    expect((await sair(app, sessao, 'logout-chave-0002')).status).toBe(200);

    const repetida = await sair(app, sessao, 'logout-chave-0002');

    expect(repetida.status).toBe(401);
    expect(erroDe(repetida).codigo).toBe('sessao_invalida');
    expect(repetida.headers['cache-control']).toBe('no-store');
    expect(await auditoriasDo(usuarioId, 'auth.logout')).toHaveLength(1);
  });

  it('sem Idempotency-Key → 400 idempotency_key_obrigatoria e a sessão continua', async () => {
    const app = novaApp();
    const { usuarioId, email } = await usuarioComEmpresa();
    const sessao = await entrar(app, email);
    const resposta = await request(app)
      .post(`${PREFIXO}/logout`)
      .set('Cookie', `sid=${sessao.sid}`)
      .set('X-CSRF-Token', sessao.csrf)
      .send({});
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('idempotency_key_obrigatoria');
    expect((await sessaoAtualDo(usuarioId)).revogadaEm).toBeNull();
  });

  it('logout de uma sessão não derruba outra sessão do mesmo usuário', async () => {
    const app = novaApp();
    const { email } = await usuarioComEmpresa();
    const primeira = await entrar(app, email);
    const segunda = await entrar(app, email);
    expect((await sair(app, primeira, 'logout-chave-0003')).status).toBe(200);
    expect((await lerMe(app, segunda.sid)).status).toBe(200);
  });

  it('sem sessão → 401 antes do CSRF e da idempotência', async () => {
    const resposta = await request(novaApp())
      .post(`${PREFIXO}/logout`)
      .set('Idempotency-Key', 'logout-chave-0004')
      .send({});
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('nao_autenticado');
  });
});
