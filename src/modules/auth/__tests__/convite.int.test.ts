// S1.4 · convite (docs/04 P06): POST /auth/aceitar-convite (conta nova, senha '!') e
// POST /auth/aceitar-convite-logado (quem já tem senha: sessão + CSRF + Idempotency-Key).
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { HasherDeSenha } from '../../../infra/seguranca/hasher-de-senha.js';
import {
  auditoriasDo,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  lerMe,
  MeResposta,
  mudarStatusDaEmpresa,
  novaApp,
  PREFIXO,
  tentarLogin,
  valorDoCookie,
  vincular,
} from './cenario-de-auth.js';
import {
  aceitar,
  aceitarLogado,
  ConviteAceitoResposta,
  credenciaisDo,
  criarConvidado,
  emitirToken,
  novaChave,
  redefinir,
  SENHA_NOVA,
  statusDoVinculo,
  tokenPeloClaro,
} from './cenario-de-senha.js';

afterAll(encerrarTudo);

const hasher = new HasherDeSenha();
const MINUTOS_CONVITE = 2880;

function codigo(resposta: request.Response): string {
  return erroDe(resposta).codigo;
}

interface ConviteNovo {
  readonly app: Express;
  readonly usuarioId: string;
  readonly email: string;
  readonly empresa: string;
  readonly token: string;
}

/** Convidado de conta nova (senha '!') com vínculo `convidado` e o token do convite. */
async function conviteDeContaNova(): Promise<ConviteNovo> {
  const app = novaApp();
  const usuario = await criarConvidado();
  const empresa = await criarEmpresa({ nome: 'Padaria' });
  await vincular(empresa, usuario.id, { status: 'convidado', papel: 'financeiro' });
  const token = await emitirToken(usuario.id, 'convite', {
    organizacaoId: empresa,
    minutos: MINUTOS_CONVITE,
  });
  return { app, usuarioId: usuario.id, email: usuario.email, empresa, token };
}

function semSegredo(corpo: unknown, token: string): void {
  const texto = JSON.stringify(corpo);
  expect(texto).not.toContain(token);
  expect(texto).not.toMatch(/token=/);
  expect(texto).not.toMatch(/https?:\/\//);
}

describe('POST /auth/aceitar-convite (conta nova, senha "!")', () => {
  it('200: senha definida, vínculo convidado→ativo, e-mail verificado, token consumido, sem cookie', async () => {
    const { app, usuarioId, empresa, token } = await conviteDeContaNova();

    const resposta = await aceitar(app, token);

    expect(resposta.status).toBe(200);
    expect(ConviteAceitoResposta.parse(resposta.body).dados.organizacaoId).toBe(empresa);
    expect(resposta.headers['cache-control']).toBe('no-store');
    expect(resposta.headers['set-cookie']).toBeUndefined();
    semSegredo(resposta.body, token);
    const credenciais = await credenciaisDo(usuarioId);
    expect(await hasher.confere(credenciais.senhaHash, SENHA_NOVA)).toBe(true);
    expect(credenciais.emailVerificadoEm).not.toBeNull();
    expect(await statusDoVinculo(empresa, usuarioId)).toBe('ativo');
    expect((await tokenPeloClaro(token))?.usadoEm).not.toBeNull();
  });

  it('auditoria auth.aceitar_convite na empresa do convite, com antes/depois do vínculo', async () => {
    const { app, usuarioId, empresa, token } = await conviteDeContaNova();
    expect((await aceitar(app, token)).status).toBe(200);

    const auditorias = await auditoriasDo(usuarioId, 'auth.aceitar_convite');
    expect(auditorias).toHaveLength(1);
    expect(auditorias[0]).toMatchObject({
      organizacaoId: empresa,
      entidadeTipo: 'organizacao_usuario',
      antes: { status: 'convidado' },
      depois: { status: 'ativo' },
    });
    expect(JSON.stringify(auditorias)).not.toContain(SENHA_NOVA);
  });

  it('depois do aceite, o login com a senha nova cai na empresa do convite', async () => {
    const { app, email, empresa, token } = await conviteDeContaNova();
    expect((await aceitar(app, token)).status).toBe(200);

    const login = await tentarLogin(app, email, SENHA_NOVA);

    expect(login.status).toBe(200);
    expect(MeResposta.parse(login.body).dados.organizacaoAtiva?.organizacaoId).toBe(empresa);
  });

  it('quem já tem senha → 422 convite_exige_login; token, senha e vínculo intactos', async () => {
    const usuario = await criarUsuario();
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id, { status: 'convidado' });
    const token = await emitirToken(usuario.id, 'convite', { organizacaoId: empresa });
    const antes = await credenciaisDo(usuario.id);

    const resposta = await aceitar(novaApp(), token);

    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('convite_exige_login');
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
    expect((await credenciaisDo(usuario.id)).senhaHash).toBe(antes.senhaHash);
    expect(await statusDoVinculo(empresa, usuario.id)).toBe('convidado');
  });

  it('vínculo suspenso antes do aceite → 422 token_invalido e nada muda', async () => {
    const usuario = await criarConvidado();
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id, { status: 'suspenso' });
    const token = await emitirToken(usuario.id, 'convite', { organizacaoId: empresa });

    const resposta = await aceitar(novaApp(), token);

    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('token_invalido');
    const credenciais = await credenciaisDo(usuario.id);
    expect(credenciais.senhaHash).toBe('!');
    expect(credenciais.emailVerificadoEm).toBeNull();
    expect(await statusDoVinculo(empresa, usuario.id)).toBe('suspenso');
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
    expect(await auditoriasDo(usuario.id, 'auth.aceitar_convite')).toEqual([]);
  });

  it('token de redefinição → 422 token_invalido e a senha segue "!"', async () => {
    const usuario = await criarConvidado();
    const token = await emitirToken(usuario.id, 'redefinir_senha');
    const resposta = await aceitar(novaApp(), token);
    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('token_invalido');
    expect((await credenciaisDo(usuario.id)).senhaHash).toBe('!');
  });

  it('token vencido → 422 token_invalido', async () => {
    const usuario = await criarConvidado();
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id, { status: 'convidado' });
    const token = await emitirToken(usuario.id, 'convite', { organizacaoId: empresa, minutos: -1 });
    const resposta = await aceitar(novaApp(), token);
    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('token_invalido');
  });

  it('senha fraca → 422 senha_fraca sem consumir o token', async () => {
    const { app, token } = await conviteDeContaNova();
    const resposta = await aceitar(app, token, 'password');
    expect(resposta.status).toBe(422);
    expect(erroDe(resposta)).toMatchObject({ codigo: 'senha_fraca', detalhes: { motivo: 'comum' } });
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
  });

  it('corrida: o mesmo token em paralelo → um 200 e um 422; uma auditoria só', async () => {
    const { app, usuarioId, empresa, token } = await conviteDeContaNova();

    const respostas = await Promise.all([
      aceitar(app, token, 'Senha-Corrida-Um-11'),
      aceitar(app, token, 'Senha-Corrida-Dois-22'),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 422]);
    const perdedora = respostas.find((r) => r.status === 422);
    expect(['token_invalido', 'convite_exige_login']).toContain(
      perdedora === undefined ? '' : codigo(perdedora),
    );
    expect(await statusDoVinculo(empresa, usuarioId)).toBe('ativo');
    expect(await auditoriasDo(usuarioId, 'auth.aceitar_convite')).toHaveLength(1);
  });

  it('campo desconhecido → 400', async () => {
    const resposta = await request(novaApp())
      .post(`${PREFIXO}/aceitar-convite`)
      .send({ token: 'A'.repeat(43), senha: SENHA_NOVA, organizacaoId: 'x' });
    expect(resposta.status).toBe(400);
    expect(resposta.headers['cache-control']).toBe('no-store');
  });

  it('nenhuma resposta (erro, sucesso, repetição) traz link ou token', async () => {
    const { app, token } = await conviteDeContaNova();
    const respostas = [
      await aceitar(app, token, 'curta'),
      await aceitar(app, token),
      await aceitar(app, token),
    ];
    expect(respostas.map((r) => r.status)).toEqual([422, 200, 422]);
    for (const resposta of respostas) semSegredo(resposta.body, token);
  });
});

interface ConviteLogado {
  readonly app: Express;
  readonly usuarioId: string;
  readonly email: string;
  readonly atual: string;
  readonly convidante: string;
  readonly token: string;
}

/** Usuário com senha, ativo na empresa `atual` e convidado pela `convidante`. */
async function conviteDeQuemTemSenha(): Promise<ConviteLogado> {
  const app = novaApp();
  const usuario = await criarUsuario();
  const atual = await criarEmpresa({ nome: 'Atual' });
  const convidante = await criarEmpresa({ nome: 'Convidante' });
  await vincular(atual, usuario.id);
  await vincular(convidante, usuario.id, { status: 'convidado' });
  const token = await emitirToken(usuario.id, 'convite', { organizacaoId: convidante });
  return { app, usuarioId: usuario.id, email: usuario.email, atual, convidante, token };
}

const MeComVinculos = z.object({
  dados: z.object({
    organizacaoAtiva: z.object({ organizacaoId: z.uuid() }).nullable(),
    vinculos: z.array(z.object({ organizacaoId: z.uuid() })),
  }),
});

describe('POST /auth/aceitar-convite-logado (quem já tem senha)', () => {
  it('401 sem cookie de sessão; o token não é consumido', async () => {
    const { app, token } = await conviteDeQuemTemSenha();
    const resposta = await request(app)
      .post(`${PREFIXO}/aceitar-convite-logado`)
      .set('Idempotency-Key', novaChave('convite'))
      .send({ token });
    expect(resposta.status).toBe(401);
    expect(codigo(resposta)).toBe('nao_autenticado');
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
  });

  it('403 sem o token CSRF', async () => {
    const { app, email, token } = await conviteDeQuemTemSenha();
    const sessao = await entrar(app, email);
    const resposta = await request(app)
      .post(`${PREFIXO}/aceitar-convite-logado`)
      .set('Cookie', `sid=${sessao.sid}`)
      .set('Idempotency-Key', novaChave('convite'))
      .send({ token });
    expect(resposta.status).toBe(403);
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
  });

  it('400 idempotency_key_obrigatoria sem Idempotency-Key', async () => {
    const { app, email, token } = await conviteDeQuemTemSenha();
    const sessao = await entrar(app, email);
    const resposta = await request(app)
      .post(`${PREFIXO}/aceitar-convite-logado`)
      .set('Cookie', `sid=${sessao.sid}`)
      .set('X-CSRF-Token', sessao.csrf)
      .send({ token });
    expect(resposta.status).toBe(400);
    expect(codigo(resposta)).toBe('idempotency_key_obrigatoria');
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
  });

  it('token de outro usuário → 422 token_invalido; o convite do outro segue pendente', async () => {
    const { app, email } = await conviteDeQuemTemSenha();
    const outro = await criarUsuario();
    const empresa = await criarEmpresa();
    await vincular(empresa, outro.id, { status: 'convidado' });
    const tokenDoOutro = await emitirToken(outro.id, 'convite', { organizacaoId: empresa });
    const sessao = await entrar(app, email);

    const resposta = await aceitarLogado(app, { sessao, token: tokenDoOutro, chave: novaChave('convite') });

    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('token_invalido');
    expect((await tokenPeloClaro(tokenDoOutro))?.usadoEm).toBeNull();
    expect(await statusDoVinculo(empresa, outro.id)).toBe('convidado');
  });

  it('token de redefinição → 422 token_invalido', async () => {
    const { app, usuarioId, email } = await conviteDeQuemTemSenha();
    const token = await emitirToken(usuarioId, 'redefinir_senha');
    const sessao = await entrar(app, email);
    const resposta = await aceitarLogado(app, { sessao, token, chave: novaChave('convite') });
    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('token_invalido');
  });

  it('200: vínculo ativo; senha e empresa ativa não mudam; e-mail verificado; auditoria na convidante', async () => {
    const { app, usuarioId, email, convidante, token } = await conviteDeQuemTemSenha();
    const sessao = await entrar(app, email);
    const antes = await credenciaisDo(usuarioId);

    const resposta = await aceitarLogado(app, { sessao, token, chave: novaChave('convite') });

    expect(resposta.status).toBe(200);
    expect(ConviteAceitoResposta.parse(resposta.body).dados.organizacaoId).toBe(convidante);
    expect(resposta.headers['cache-control']).toBe('no-store');
    semSegredo(resposta.body, token);
    const depois = await credenciaisDo(usuarioId);
    expect(depois.senhaHash).toBe(antes.senhaHash);
    expect(depois.emailVerificadoEm).not.toBeNull();
    expect(await statusDoVinculo(convidante, usuarioId)).toBe('ativo');
    expect((await tokenPeloClaro(token))?.usadoEm).not.toBeNull();
    expect(await auditoriasDo(usuarioId, 'auth.aceitar_convite')).toMatchObject([
      { organizacaoId: convidante, antes: { status: 'convidado' }, depois: { status: 'ativo' } },
    ]);
  });

  it('o /me da mesma sessão mostra o vínculo novo e mantém a empresa ativa', async () => {
    const { app, email, atual, convidante, token } = await conviteDeQuemTemSenha();
    const sessao = await entrar(app, email);
    expect((await aceitarLogado(app, { sessao, token, chave: novaChave('convite') })).status).toBe(200);

    const me = await lerMe(app, sessao.sid);

    expect(me.status).toBe(200);
    const { dados } = MeComVinculos.parse(me.body);
    expect(dados.organizacaoAtiva?.organizacaoId).toBe(atual);
    expect(dados.vinculos.map((v) => v.organizacaoId).sort()).toEqual([atual, convidante].sort());
  });

  it('repetição com a mesma chave → mesma resposta com idempotent-replayed, sem nova auditoria', async () => {
    const { app, usuarioId, email, token } = await conviteDeQuemTemSenha();
    const sessao = await entrar(app, email);
    const chave = novaChave('convite');

    const primeira = await aceitarLogado(app, { sessao, token, chave });
    const segunda = await aceitarLogado(app, { sessao, token, chave });

    expect(primeira.status).toBe(200);
    expect(primeira.headers['idempotent-replayed']).toBeUndefined();
    expect(segunda.status).toBe(200);
    expect(segunda.body).toEqual(primeira.body);
    expect(segunda.headers['idempotent-replayed']).toBe('true');
    expect(await auditoriasDo(usuarioId, 'auth.aceitar_convite')).toHaveLength(1);
  });

  it('a mesma chave com outro corpo → 409 idempotencia_conflito', async () => {
    const { app, email, token } = await conviteDeQuemTemSenha();
    const sessao = await entrar(app, email);
    const chave = novaChave('convite');
    expect((await aceitarLogado(app, { sessao, token, chave })).status).toBe(200);

    const conflito = await aceitarLogado(app, { sessao, token: 'B'.repeat(43), chave });

    expect(conflito.status).toBe(409);
    expect(codigo(conflito)).toBe('idempotencia_conflito');
  });

  it('campo desconhecido (senha) → 400', async () => {
    const { app, email, token } = await conviteDeQuemTemSenha();
    const sessao = await entrar(app, email);
    const resposta = await request(app)
      .post(`${PREFIXO}/aceitar-convite-logado`)
      .set('Cookie', `sid=${sessao.sid}`)
      .set('X-CSRF-Token', sessao.csrf)
      .set('Idempotency-Key', novaChave('convite'))
      .send({ token, senha: SENHA_NOVA });
    expect(resposta.status).toBe(400);
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
  });
});

describe('Aceite em empresa que não está ativa (422 token_invalido, nada muda)', () => {
  it.each(['suspensa', 'pendente'] as const)('público, empresa %s', async (status) => {
    const { app, usuarioId, empresa, token } = await conviteDeContaNova();
    await mudarStatusDaEmpresa(empresa, status);

    const resposta = await aceitar(app, token);

    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('token_invalido');
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
    expect(await statusDoVinculo(empresa, usuarioId)).toBe('convidado');
    const credenciais = await credenciaisDo(usuarioId);
    expect(credenciais.senhaHash).toBe('!');
    expect(credenciais.emailVerificadoEm).toBeNull();
    expect(await auditoriasDo(usuarioId, 'auth.aceitar_convite')).toEqual([]);
  });

  it.each(['suspensa', 'pendente'] as const)('logado, empresa %s', async (status) => {
    const { app, usuarioId, email, convidante, token } = await conviteDeQuemTemSenha();
    const sessao = await entrar(app, email);
    const antes = await credenciaisDo(usuarioId);
    await mudarStatusDaEmpresa(convidante, status);

    const resposta = await aceitarLogado(app, { sessao, token, chave: novaChave('convite') });

    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('token_invalido');
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
    expect(await statusDoVinculo(convidante, usuarioId)).toBe('convidado');
    const depois = await credenciaisDo(usuarioId);
    expect(depois.senhaHash).toBe(antes.senhaHash);
    expect(depois.emailVerificadoEm).toBeNull();
    expect(await auditoriasDo(usuarioId, 'auth.aceitar_convite')).toEqual([]);
  });

  it('a empresa reativada: o mesmo token volta a valer', async () => {
    const { app, usuarioId, empresa, token } = await conviteDeContaNova();
    await mudarStatusDaEmpresa(empresa, 'suspensa');
    expect((await aceitar(app, token)).status).toBe(422);
    await mudarStatusDaEmpresa(empresa, 'ativa');
    expect((await aceitar(app, token)).status).toBe(200);
    expect(await statusDoVinculo(empresa, usuarioId)).toBe('ativo');
  });
});

describe('Convidado "!" que redefiniu a senha antes de aceitar', () => {
  async function convidadoQueRedefiniu(): Promise<ConviteNovo> {
    const convite = await conviteDeContaNova();
    const link = await emitirToken(convite.usuarioId, 'redefinir_senha');
    expect((await redefinir(convite.app, link)).status).toBe(200);
    return convite;
  }

  it('o aceite público passa a dar 422 convite_exige_login, sem consumir o convite', async () => {
    const { app, usuarioId, empresa, token } = await convidadoQueRedefiniu();

    const resposta = await aceitar(app, token, 'Outra-Senha-Forte-77');

    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('convite_exige_login');
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
    expect(await statusDoVinculo(empresa, usuarioId)).toBe('convidado');
    expect(await hasher.confere((await credenciaisDo(usuarioId)).senhaHash, SENHA_NOVA)).toBe(true);
  });

  it('o aceite logado funciona e a senha redefinida continua', async () => {
    const { app, usuarioId, email, empresa, token } = await convidadoQueRedefiniu();
    const login = await tentarLogin(app, email, SENHA_NOVA);
    expect(login.status).toBe(200);
    const { dados } = MeResposta.parse(login.body);
    const sessao = { sid: valorDoCookie(login, 'sid'), csrf: dados.csrfToken, me: dados };

    const resposta = await aceitarLogado(app, { sessao, token, chave: novaChave('convite') });

    expect(resposta.status).toBe(200);
    expect(ConviteAceitoResposta.parse(resposta.body).dados.organizacaoId).toBe(empresa);
    expect(await statusDoVinculo(empresa, usuarioId)).toBe('ativo');
    expect(await hasher.confere((await credenciaisDo(usuarioId)).senhaHash, SENHA_NOVA)).toBe(true);
  });
});
