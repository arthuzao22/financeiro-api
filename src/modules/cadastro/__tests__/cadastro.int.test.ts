// S2.5 · autocadastro no Postgres real (D38): os três ramos com 202 (novo, e-mail com conta,
// documento já usado), o honeypot, a confirmação pelo link (worker real), o login depois, o
// /auth/me com o cadastro em análise, a notificação da plataforma e o aprovar exigindo a confirmação.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MARCADOR_SENHA_INUTILIZAVEL } from '../../../domain/autenticacao/politica-de-senha.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  auditoriasDo,
  criarUsuario,
  encerrarTudo,
  erroDe,
  lerMe,
  MeResposta,
  novaApp,
  tentarLogin,
  valorDoCookie,
} from '../../auth/__tests__/cenario-de-auth.js';
import { eventosDo, SENHA_NOVA, tokenDoTexto } from '../../auth/__tests__/cenario-de-senha.js';
import {
  criarAdmin,
  encerrarDono,
  entrarComoAdmin,
} from '../../plataforma/__tests__/cenario-de-plataforma.js';
import { TERMOS_VERSAO } from '../services/cadastro.service.js';
import {
  cadastrar,
  cadastroDoEmail,
  type Cadastrado,
  cnpjNovo,
  confirmar,
  corpoDoCadastro,
  emailDoCadastro,
  empresasComDocumento,
  eventosComEmail,
  montarWorkerDoCadastro,
  notificacoesDaEmpresa,
} from './cenario-de-cadastro.js';

const ACEITO = { dados: { recebido: true } };
const worker = montarWorkerDoCadastro();

let app: Express;

/** App novo por teste: o rate limit do cadastro (5 por IP a cada hora) fica em memória, por container. */
beforeEach(() => {
  app = novaApp();
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarDono();
});

function definido<T>(valor: T | null | undefined): T {
  if (valor === null || valor === undefined) throw new Error('esperava um valor');
  return valor;
}

/** Um autocadastro novo, já conferido. */
async function cadastroNovo(): Promise<{ email: string; cadastro: Cadastrado }> {
  const email = emailDoCadastro();
  const resposta = await cadastrar(app, corpoDoCadastro({ email }));
  expect(resposta.status).toBe(202);
  return { email, cadastro: definido(await cadastroDoEmail(email)) };
}

/** O link que o worker mandaria (token novo a cada chamada). */
async function tokenDaVerificacao(usuarioId: string): Promise<string> {
  const email = definido(await worker.verificacao.preparar(usuarioId));
  return tokenDoTexto(email.texto);
}

describe('POST /cadastro (S2.5)', () => {
  it('e-mail novo e documento livre: 202, empresa pendente/auto, usuário sem senha e vínculo admin ativo', async () => {
    const { cadastro } = await cadastroNovo();
    expect(cadastro).toMatchObject({
      status: 'pendente',
      origemCadastro: 'auto',
      papel: 'admin_empresa',
      statusDoVinculo: 'ativo',
      emailVerificadoEm: null,
    });
    expect(cadastro.senhaHash.startsWith(MARCADOR_SENHA_INUTILIZAVEL)).toBe(true);
    const eventos = await eventosDo(cadastro.usuarioId, 'cadastro.verificacao_solicitada');
    expect(eventos.map((e) => [e.organizacaoId, e.payload])).toEqual([
      [cadastro.organizacaoId, { usuarioId: cadastro.usuarioId }],
    ]);
  });

  it('audita cadastro.criado com a versão dos termos e a origem, sem o documento', async () => {
    const { cadastro } = await cadastroNovo();
    const [registro] = await auditoriasDo(cadastro.usuarioId, 'cadastro.criado');
    expect(registro?.organizacaoId).toBe(cadastro.organizacaoId);
    expect(registro?.depois).toMatchObject({
      termosVersao: TERMOS_VERSAO,
      aceite: { userAgent: 'teste-cadastro' },
    });
    expect(JSON.stringify(registro?.depois)).not.toContain('documento');
  });

  it('e-mail que já tem conta: 202, nada é criado e sai o aviso de conta existente', async () => {
    const conta = await criarUsuario();
    const documento = cnpjNovo();
    const resposta = await cadastrar(app, corpoDoCadastro({ email: conta.email, documento }));
    expect(resposta.status).toBe(202);
    expect(resposta.body).toEqual(ACEITO);
    expect(await empresasComDocumento(documento)).toBe(0);
    expect(await eventosDo(conta.id, 'cadastro.conta_existente')).toHaveLength(1);
    const aviso = definido(await worker.contaExistente.preparar(conta.id));
    expect(aviso.assunto).toBe('Você já tem uma conta no ZFlow');
  });

  it('conta sem senha com cadastro pendente: o aviso de conta existente reenvia a verificação', async () => {
    const { email, cadastro } = await cadastroNovo();
    expect((await cadastrar(app, corpoDoCadastro({ email }))).status).toBe(202);
    const aviso = definido(await worker.contaExistente.preparar(cadastro.usuarioId));
    expect(aviso.assunto).toBe('Confirme seu cadastro no ZFlow');
  });

  it('documento já usado: 202, nada é criado e o aviso vai para o e-mail informado', async () => {
    const documento = cnpjNovo();
    expect((await cadastrar(app, corpoDoCadastro({ documento }))).status).toBe(202);
    const email = emailDoCadastro();
    const resposta = await cadastrar(app, corpoDoCadastro({ documento, email }));
    expect(resposta.status).toBe(202);
    expect(resposta.body).toEqual(ACEITO);
    expect(await cadastroDoEmail(email)).toBeNull();
    expect(await empresasComDocumento(documento)).toBe(1);
    expect(await eventosComEmail(email)).toEqual([
      { tipo: 'cadastro.documento_existente', organizacaoId: null },
    ]);
  });

  it('honeypot preenchido: 202 sem gravar nem enviar nada', async () => {
    const email = emailDoCadastro();
    const documento = cnpjNovo();
    const corpo = corpoDoCadastro({ email, documento, extras: { site: 'http://spam.example' } });
    const resposta = await cadastrar(app, corpo);
    expect(resposta.status).toBe(202);
    expect(await cadastroDoEmail(email)).toBeNull();
    expect(await empresasComDocumento(documento)).toBe(0);
    expect(await eventosComEmail(email)).toEqual([]);
  });

  it('rate limit: o 4º pedido do mesmo e-mail na hora → 429 limite_excedido', async () => {
    const email = emailDoCadastro();
    for (let i = 0; i < 3; i += 1) {
      expect((await cadastrar(app, corpoDoCadastro({ email }))).status).toBe(202);
    }
    const quarto = await cadastrar(app, corpoDoCadastro({ email }));
    expect(quarto.status).toBe(429);
    expect(erroDe(quarto).codigo).toBe('limite_excedido');
  });

  it.each([
    ['campo desconhecido', { senha: 'x' }],
    ['sem aceite dos termos', { aceiteDosTermos: false }],
  ])('%s → 400 validacao', async (_caso, extras) => {
    const resposta = await cadastrar(app, corpoDoCadastro({ extras }));
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });
});

describe('POST /cadastro/confirmar (S2.5)', () => {
  it('confirma o e-mail, define a senha, audita, publica o evento; o login entra sem empresa ativa', async () => {
    const { email, cadastro } = await cadastroNovo();
    const token = await tokenDaVerificacao(cadastro.usuarioId);
    expect(await tentarLogin(app, email, SENHA_NOVA)).toHaveProperty('status', 401);
    const resposta = await confirmar(app, { token, senha: SENHA_NOVA });
    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ dados: { cadastroConfirmado: true } });
    const depois = definido(await cadastroDoEmail(email));
    expect(depois.emailVerificadoEm).not.toBeNull();
    expect(await auditoriasDo(cadastro.usuarioId, 'cadastro.confirmado')).toHaveLength(1);
    const eventos = await eventosDo(cadastro.usuarioId, 'cadastro.confirmado');
    expect(eventos.map((e) => e.payload)).toEqual([
      { usuarioId: cadastro.usuarioId, organizacaoId: cadastro.organizacaoId },
    ]);
    const login = await tentarLogin(app, email, SENHA_NOVA);
    expect(login.status).toBe(200);
    const me = MeResposta.parse(login.body).dados;
    expect(me.organizacaoAtiva).toBeNull();
    expect(me.cadastrosEmAnalise).toEqual([
      { organizacaoId: cadastro.organizacaoId, nomeFantasia: 'Padaria Auto', status: 'pendente' },
    ]);
  });

  it('token já usado ou inválido → 422 token_invalido; senha fraca → 422 senha_fraca', async () => {
    const { cadastro } = await cadastroNovo();
    const token = await tokenDaVerificacao(cadastro.usuarioId);
    expect(erroDe(await confirmar(app, { token, senha: '123' })).codigo).toBe('senha_fraca');
    expect((await confirmar(app, { token, senha: SENHA_NOVA })).status).toBe(200);
    const repetido = await confirmar(app, { token, senha: SENHA_NOVA });
    expect(repetido.status).toBe(422);
    expect(erroDe(repetido).codigo).toBe('token_invalido');
    expect(erroDe(await confirmar(app, { token: 'x'.repeat(43), senha: SENHA_NOVA })).codigo).toBe(
      'token_invalido',
    );
  });

  it('a sessão da empresa pendente recebe 403 sem_organizacao_ativa nas rotas de empresa', async () => {
    const { email, cadastro } = await cadastroNovo();
    await confirmar(app, { token: await tokenDaVerificacao(cadastro.usuarioId), senha: SENHA_NOVA });
    const sessao = await entrarComSenha(email);
    const resposta = await request(app).get('/api/v1/organizacao').set('Cookie', `sid=${sessao}`);
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('sem_organizacao_ativa');
    expect((await lerMe(app, sessao)).status).toBe(200);
  });
});

describe('Plataforma e o autocadastro (S2.5)', () => {
  it('aprovar sem confirmação → 422 cadastro_nao_confirmado; confirmado: notifica os admins e aprova', async () => {
    const admin = await criarAdmin();
    const sessao = await entrarComoAdmin(app, admin.email);
    const { cadastro } = await cadastroNovo();
    const aprovar = async (): Promise<request.Response> =>
      request(app)
        .post(`/api/v1/plataforma/organizacoes/${cadastro.organizacaoId}/aprovar`)
        .set('Cookie', `sid=${sessao.sid}`)
        .set('X-CSRF-Token', sessao.csrf)
        .set('Idempotency-Key', `chave-${novoUuidV7()}`)
        .send({ versao: 1 });
    const recusada = await aprovar();
    expect(recusada.status).toBe(422);
    expect(erroDe(recusada).codigo).toBe('cadastro_nao_confirmado');
    await confirmar(app, { token: await tokenDaVerificacao(cadastro.usuarioId), senha: SENHA_NOVA });
    const dados = { organizacaoId: cadastro.organizacaoId, usuarioId: cadastro.usuarioId };
    await worker.notificar.executar(dados);
    await worker.notificar.executar(dados);
    const notificacoes = await notificacoesDaEmpresa(cadastro.organizacaoId);
    expect(notificacoes.filter((n) => n.usuarioId === admin.id)).toEqual([
      { usuarioId: admin.id, tipo: 'cadastro_confirmado' },
    ]);
    const aprovada = await aprovar();
    expect(aprovada.status).toBe(200);
    expect(aprovada.body).toMatchObject({ dados: { status: 'ativa', cadastroConfirmado: true } });
  });
});

/** Login com a senha definida na confirmação; devolve o cookie `sid`. */
async function entrarComSenha(email: string): Promise<string> {
  const resposta = await tentarLogin(app, email, SENHA_NOVA);
  expect(resposta.status).toBe(200);
  return valorDoCookie(resposta, 'sid');
}
