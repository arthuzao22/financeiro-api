// S1.3 · login web (docs/04 P06): POST /auth/login, cookies, auditoria, respostas iguais para
// credencial errada, bloqueio da conta (5 falhas / 15 min) e rate limit por e-mail e por IP.
import { createHash } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  auditoriasDo,
  cookie,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  erroSemRequestId,
  estadoDoUsuario,
  gravarBloqueio,
  lerMe,
  MeResposta,
  novaApp,
  PREFIXO,
  SENHA,
  sessaoAtualDo,
  sessoesDo,
  tentarLogin,
  valorDoCookie,
  vincular,
} from './cenario-de-auth.js';

afterAll(encerrarTudo);

const MINUTO = 60_000;
const SETE_DIAS_S = 7 * 24 * 60 * 60;

describe('POST /auth/login: caminho feliz', () => {
  it('200 com cookie sid (HttpOnly, SameSite=Lax), cookie csrf legível e csrfToken no corpo', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const empresa = await criarEmpresa({ nome: 'Padaria' });
    await vincular(empresa, usuario.id, { papel: 'financeiro' });

    const resposta = await tentarLogin(app, usuario.email);

    expect(resposta.status).toBe(200);
    const sid = cookie(resposta, 'sid');
    expect(sid).toMatch(/HttpOnly/);
    expect(sid).toMatch(/SameSite=Lax/);
    expect(sid).toMatch(/Path=\//);
    expect(sid).toMatch(new RegExp(`Max-Age=${String(SETE_DIAS_S)}`));
    expect(sid).not.toMatch(/Secure/);
    const csrf = cookie(resposta, 'csrf');
    expect(csrf).not.toMatch(/HttpOnly/);
    expect(csrf).toMatch(/SameSite=Lax/);
    const { dados } = MeResposta.parse(resposta.body);
    expect(valorDoCookie(resposta, 'csrf')).toBe(dados.csrfToken);
    expect(dados.usuario).toEqual({
      id: usuario.id,
      nome: 'Usuário Teste',
      email: usuario.email,
      adminPlataforma: false,
    });
    expect(dados.organizacaoAtiva).toMatchObject({
      organizacaoId: empresa,
      nome: 'Padaria',
      papel: 'financeiro',
    });
    expect(resposta.headers['cache-control']).toBe('no-store');
  });

  it('o banco guarda só o sha256 do token; o token não aparece no corpo', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const resposta = await tentarLogin(app, usuario.email);
    const token = valorDoCookie(resposta, 'sid');

    const sessao = await sessaoAtualDo(usuario.id);
    expect(sessao.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(sessao.tokenHash).not.toBe(token);
    expect(JSON.stringify(resposta.body)).not.toContain(token);
    // criada_em vem do relógio do banco e expira_em do da API: só a ordem de grandeza.
    const duracao = sessao.expiraEm.getTime() - sessao.criadaEm.getTime();
    expect(Math.abs(duracao - SETE_DIAS_S * 1000)).toBeLessThan(5000);
    expect(sessao.revogadaEm).toBeNull();
  });

  it('nenhum campo sensível na resposta (senha, hash, falhas, bloqueio)', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const json = JSON.stringify((await tentarLogin(app, usuario.email)).body);
    for (const proibido of ['senha', 'Hash', 'hash', 'falhas', 'bloqueado', SENHA]) {
      expect(json).not.toContain(proibido);
    }
  });

  it('grava a auditoria auth.login (sem empresa, com a sessão, a origem e a empresa ativa)', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id);

    await entrar(app, usuario.email);

    const sessao = await sessaoAtualDo(usuario.id);
    const auditorias = await auditoriasDo(usuario.id, 'auth.login');
    expect(auditorias).toHaveLength(1);
    expect(auditorias[0]).toMatchObject({
      organizacaoId: null,
      entidadeTipo: 'sessao',
      entidadeId: sessao.id,
      depois: { organizacaoAtivaId: empresa },
    });
    expect(auditorias[0]?.ip).not.toBeNull();
    expect(auditorias[0]?.requestId).not.toBeNull();
  });

  it('zera falhas e grava o último login; e-mail com maiúsculas e espaços entra', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    await gravarBloqueio(usuario.id, null, 3);

    const resposta = await tentarLogin(app, `  ${usuario.email.toUpperCase()} `);

    expect(resposta.status).toBe(200);
    const estado = await estadoDoUsuario(usuario.id);
    expect(estado.falhasLogin).toBe(0);
    expect(estado.ultimoLoginEm).not.toBeNull();
  });

  it('sem vínculo ativo, entra com organizacaoAtiva null', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const { me } = await entrar(app, usuario.email);
    expect(me.organizacaoAtiva).toBeNull();
    expect(me.vinculos).toEqual([]);
    expect((await sessaoAtualDo(usuario.id)).organizacaoAtivaId).toBeNull();
  });

  it('a empresa ativa é a do primeiro vínculo ativo em empresa ativa (pula suspensos e convites)', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const suspensa = await criarEmpresa({ status: 'suspensa' });
    await vincular(suspensa, usuario.id);
    const comVinculoSuspenso = await criarEmpresa();
    await vincular(comVinculoSuspenso, usuario.id, { status: 'suspenso' });
    const convite = await criarEmpresa();
    await vincular(convite, usuario.id, { status: 'convidado' });
    const primeira = await criarEmpresa();
    await vincular(primeira, usuario.id);
    const segunda = await criarEmpresa();
    await vincular(segunda, usuario.id);

    const { me } = await entrar(app, usuario.email);

    expect(me.organizacaoAtiva?.organizacaoId).toBe(primeira);
    expect(me.vinculos.map((v) => v.organizacaoId)).toEqual([primeira, segunda]);
  });

  it('400 com campo desconhecido no corpo, sem tocar a conta', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const resposta = await request(app)
      .post(`${PREFIXO}/login`)
      .send({ email: usuario.email, senha: SENHA, lembrar: true });
    expect(resposta.status).toBe(400);
    expect(await sessoesDo(usuario.id)).toEqual([]);
  });
});

describe('POST /auth/login: a mesma recusa para toda credencial que não serve', () => {
  it('senha errada → 401 credenciais_invalidas e soma uma falha', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const resposta = await tentarLogin(app, usuario.email, 'senha-errada');
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('credenciais_invalidas');
    expect(resposta.headers['set-cookie']).toBeUndefined();
    expect((await estadoDoUsuario(usuario.id)).falhasLogin).toBe(1);
    expect(await sessoesDo(usuario.id)).toEqual([]);
  });

  it('e-mail inexistente, usuário inativo e senha inutilizável (!) respondem igual à senha errada', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const inativo = await criarUsuario({ ativo: false });
    const semSenha = await criarUsuario({ senhaHash: '!convite' });
    const referencia = await tentarLogin(app, usuario.email, 'senha-errada');

    const casos = [
      await tentarLogin(app, 'ninguem-com-este-email@teste.local'),
      await tentarLogin(app, inativo.email),
      await tentarLogin(app, semSenha.email),
      await tentarLogin(app, semSenha.email, '!convite'),
      await tentarLogin(app, semSenha.email, '!'),
    ];

    for (const resposta of casos) {
      expect(resposta.status).toBe(referencia.status);
      expect(erroSemRequestId(resposta)).toEqual(erroSemRequestId(referencia));
      expect(resposta.headers['set-cookie']).toBeUndefined();
    }
    expect(erroSemRequestId(referencia).codigo).toBe('credenciais_invalidas');
  });

  it('usuário inativo e senha inutilizável não abrem sessão nem somam falha', async () => {
    const app = novaApp();
    const inativo = await criarUsuario({ ativo: false });
    const semSenha = await criarUsuario({ senhaHash: '!' });
    await tentarLogin(app, inativo.email);
    await tentarLogin(app, semSenha.email, '!');
    for (const id of [inativo.id, semSenha.id]) {
      expect(await sessoesDo(id)).toEqual([]);
      expect((await estadoDoUsuario(id)).falhasLogin).toBe(0);
    }
  });
});

describe('POST /auth/login: bloqueio da conta (5 falhas seguidas, 15 min)', () => {
  it('4 falhas e depois a senha certa: entra e zera a contagem', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    for (let i = 0; i < 4; i++) await tentarLogin(app, usuario.email, 'senha-errada');
    expect((await estadoDoUsuario(usuario.id)).falhasLogin).toBe(4);

    expect((await tentarLogin(app, usuario.email)).status).toBe(200);
    expect(await estadoDoUsuario(usuario.id)).toMatchObject({ falhasLogin: 0, bloqueadoAte: null });
  });

  it('a 5ª falha grava bloqueado_ate (+15 min) e zera a contagem; a senha certa no bloqueio dá 401', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const inicio = Date.now();
    for (let i = 0; i < 5; i++) await tentarLogin(app, usuario.email, 'senha-errada');
    const fim = Date.now();

    const estado = await estadoDoUsuario(usuario.id);
    expect(estado.falhasLogin).toBe(0);
    const ate = estado.bloqueadoAte?.getTime() ?? 0;
    expect(ate).toBeGreaterThanOrEqual(inicio + 15 * MINUTO - 1000);
    expect(ate).toBeLessThanOrEqual(fim + 15 * MINUTO + 1000);

    const durante = await tentarLogin(app, usuario.email);
    expect(durante.status).toBe(401);
    expect(erroDe(durante).codigo).toBe('credenciais_invalidas');
    expect(await sessoesDo(usuario.id)).toEqual([]);
    expect((await estadoDoUsuario(usuario.id)).bloqueadoAte?.getTime()).toBe(ate);
  });

  it('falha em conta já bloqueada não soma falha nem estende bloqueado_ate', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const ate = new Date(Date.now() + 10 * MINUTO);
    await gravarBloqueio(usuario.id, ate, 3);

    await tentarLogin(app, usuario.email, 'senha-errada');
    await tentarLogin(app, usuario.email, 'senha-errada');

    const estado = await estadoDoUsuario(usuario.id);
    expect(estado.falhasLogin).toBe(3);
    expect(estado.bloqueadoAte?.getTime()).toBe(ate.getTime());
  });

  it('vencido o bloqueio, a senha certa entra e limpa bloqueado_ate', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    for (let i = 0; i < 5; i++) await tentarLogin(app, usuario.email, 'senha-errada');
    expect((await estadoDoUsuario(usuario.id)).bloqueadoAte).not.toBeNull();

    await gravarBloqueio(usuario.id, new Date(Date.now() - 1000));

    const resposta = await tentarLogin(app, usuario.email);
    expect(resposta.status).toBe(200);
    expect(await estadoDoUsuario(usuario.id)).toMatchObject({ falhasLogin: 0, bloqueadoAte: null });
  });
});

describe('POST /auth/login: rate limit (docs/02 §6: 10 por e-mail e 30 por IP a cada 15 min)', () => {
  const CorpoLimite = z.object({ erro: z.object({ codigo: z.literal('limite_excedido') }) });

  it('11ª tentativa do mesmo e-mail → 429, mesmo com a senha certa; outro e-mail segue', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    for (let i = 0; i < 10; i++) {
      expect((await tentarLogin(app, usuario.email, 'senha-errada')).status).toBe(401);
    }

    const decima = await tentarLogin(app, usuario.email);
    expect(decima.status).toBe(429);
    CorpoLimite.parse(decima.body);
    expect(await sessoesDo(usuario.id)).toEqual([]);

    const variacao = await tentarLogin(app, ` ${usuario.email.toUpperCase()}`);
    expect(variacao.status).toBe(429);
    expect((await tentarLogin(app, 'outro-email@teste.local')).status).toBe(401);
  });

  it('31ª tentativa do mesmo IP (e-mails diferentes) → 429', async () => {
    const app = novaApp();
    for (let i = 0; i < 30; i++) {
      expect((await tentarLogin(app, `ninguem-${String(i)}@teste.local`)).status).toBe(401);
    }
    const resposta = await tentarLogin(app, 'mais-um@teste.local');
    expect(resposta.status).toBe(429);
    CorpoLimite.parse(resposta.body);
  });

  it('o login com sucesso também conta no limite do e-mail', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    for (let i = 0; i < 10; i++) expect((await tentarLogin(app, usuario.email)).status).toBe(200);
    expect((await tentarLogin(app, usuario.email)).status).toBe(429);
  });
});

describe('POST /auth/login: cookie de sessão anterior no navegador', () => {
  it('revoga a sessão anterior do mesmo usuário', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const antiga = await entrar(app, usuario.email);

    const nova = await request(app)
      .post(`${PREFIXO}/login`)
      .set('Cookie', `sid=${antiga.sid}`)
      .send({ email: usuario.email, senha: SENHA });

    expect(nova.status).toBe(200);
    const [atual, anterior] = await sessoesDo(usuario.id);
    expect(atual?.revogadaEm).toBeNull();
    expect(anterior?.revogadaEm).not.toBeNull();
    expect(erroDe(await lerMe(app, antiga.sid)).codigo).toBe('sessao_invalida');
    expect((await lerMe(app, valorDoCookie(nova, 'sid'))).status).toBe(200);
  });

  it('revoga a sessão anterior de outro usuário (troca de conta no mesmo navegador)', async () => {
    const app = novaApp();
    const ana = await criarUsuario();
    const beto = await criarUsuario();
    const daAna = await entrar(app, ana.email);

    const resposta = await request(app)
      .post(`${PREFIXO}/login`)
      .set('Cookie', `sid=${daAna.sid}`)
      .send({ email: beto.email, senha: SENHA });

    expect(resposta.status).toBe(200);
    expect((await sessaoAtualDo(ana.id)).revogadaEm).not.toBeNull();
    expect((await lerMe(app, daAna.sid)).status).toBe(401);
  });

  it('login recusado não revoga a sessão anterior', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const antiga = await entrar(app, usuario.email);

    const resposta = await request(app)
      .post(`${PREFIXO}/login`)
      .set('Cookie', `sid=${antiga.sid}`)
      .send({ email: usuario.email, senha: 'senha-errada' });

    expect(resposta.status).toBe(401);
    expect((await sessaoAtualDo(usuario.id)).revogadaEm).toBeNull();
    expect((await lerMe(app, antiga.sid)).status).toBe(200);
  });

  it('cookie anterior inválido ou de formato errado não atrapalha o login', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    for (const lixo of ['x', 'a'.repeat(43)]) {
      const resposta = await request(app)
        .post(`${PREFIXO}/login`)
        .set('Cookie', `sid=${lixo}`)
        .send({ email: usuario.email, senha: SENHA });
      expect(resposta.status).toBe(200);
    }
  });
});
