// S1.4 · senha (docs/04 P06): esqueci-senha, redefinir-senha e D28 (a 5ª falha publica o aviso;
// redefinir destrava a conta). O convite está em convite.int.test.ts.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { HasherDeSenha } from '../../../infra/seguranca/hasher-de-senha.js';
import {
  auditoriasDo,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  estadoDoUsuario,
  gravarBloqueio,
  lerMe,
  novaApp,
  PREFIXO,
  SENHA,
  sessoesDo,
  tentarLogin,
  vincular,
} from './cenario-de-auth.js';
import {
  credenciaisDo,
  desativarUsuario,
  emitirToken,
  esqueci,
  eventosDo,
  redefinir,
  SENHA_NOVA,
  tokenPeloClaro,
  tokensDo,
} from './cenario-de-senha.js';

afterAll(encerrarTudo);

const hasher = new HasherDeSenha();
const REDEFINICAO = 'auth.redefinicao_solicitada';
const BLOQUEIO = 'auth.conta_bloqueada';
const DEZ_MINUTOS = 10 * 60_000;

function codigo(resposta: request.Response): string {
  return erroDe(resposta).codigo;
}

describe('POST /auth/esqueci-senha', () => {
  it('200 {solicitado:true} para conta ativa, e-mail inexistente e usuário inativo (mesma resposta)', async () => {
    const app = novaApp();
    const ativo = await criarUsuario();
    const inativo = await criarUsuario({ ativo: false });

    const respostas = [
      await esqueci(app, { email: ativo.email }),
      await esqueci(app, { email: `nao-existe-${ativo.id}@teste.local` }),
      await esqueci(app, { email: inativo.email }),
    ];

    for (const resposta of respostas) {
      expect(resposta.status).toBe(200);
      expect(resposta.body).toEqual({ dados: { solicitado: true } });
      expect(resposta.headers['cache-control']).toBe('no-store');
      expect(resposta.headers['set-cookie']).toBeUndefined();
    }
  });

  it('só a conta ativa gera auth.redefinicao_solicitada, sem empresa e sem token no payload', async () => {
    const app = novaApp();
    const ativo = await criarUsuario();
    const inativo = await criarUsuario({ ativo: false });

    await esqueci(app, { email: ativo.email });
    await esqueci(app, { email: inativo.email });

    const eventos = await eventosDo(ativo.id);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      organizacaoId: null,
      tipo: REDEFINICAO,
      agregadoTipo: 'usuario',
      agregadoId: ativo.id,
    });
    expect(eventos[0]?.payload).toEqual({ usuarioId: ativo.id });
    expect(await eventosDo(inativo.id)).toEqual([]);
    // O token nasce no worker: a API não grava nada em tokens_senha.
    expect(await tokensDo(ativo.id)).toEqual([]);
  });

  it('e-mail com maiúsculas acha a conta (normalizado como no login)', async () => {
    const app = novaApp();
    const ativo = await criarUsuario();
    const resposta = await esqueci(app, { email: ativo.email.toUpperCase() });
    expect(resposta.status).toBe(200);
    expect(await eventosDo(ativo.id, REDEFINICAO)).toHaveLength(1);
  });

  it('o 11º pedido para o mesmo e-mail em 15 min → 429 limite_excedido, sem evento a mais', async () => {
    const app = novaApp();
    const ativo = await criarUsuario();
    for (let i = 0; i < 10; i++) expect((await esqueci(app, { email: ativo.email })).status).toBe(200);

    const estourou = await esqueci(app, { email: ativo.email });

    expect(estourou.status).toBe(429);
    expect(codigo(estourou)).toBe('limite_excedido');
    expect(await eventosDo(ativo.id, REDEFINICAO)).toHaveLength(10);
  });

  it('campo desconhecido → 400 e nenhum evento', async () => {
    const app = novaApp();
    const ativo = await criarUsuario();
    const resposta = await esqueci(app, { email: ativo.email, organizacaoId: ativo.id });
    expect(resposta.status).toBe(400);
    expect(resposta.headers['cache-control']).toBe('no-store');
    expect(await eventosDo(ativo.id)).toEqual([]);
  });

  it('e-mail inválido → 400', async () => {
    expect((await esqueci(novaApp(), { email: 'nao-e-email' })).status).toBe(400);
  });
});

describe('POST /auth/redefinir-senha: token inválido (422 token_invalido)', () => {
  it('token fora do formato (não tem 43 caracteres base64url)', async () => {
    const resposta = await redefinir(novaApp(), 'curto');
    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('token_invalido');
    expect(resposta.headers['cache-control']).toBe('no-store');
  });

  it('token no formato, mas inexistente', async () => {
    const resposta = await redefinir(novaApp(), 'A'.repeat(43));
    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('token_invalido');
  });

  it('token já usado', async () => {
    const usuario = await criarUsuario();
    const token = await emitirToken(usuario.id, 'redefinir_senha', { usado: true });
    const resposta = await redefinir(novaApp(), token);
    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('token_invalido');
  });

  it('token vencido; a senha não muda', async () => {
    const usuario = await criarUsuario();
    const antes = await credenciaisDo(usuario.id);
    const token = await emitirToken(usuario.id, 'redefinir_senha', { minutos: -1 });
    const resposta = await redefinir(novaApp(), token);
    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('token_invalido');
    expect((await credenciaisDo(usuario.id)).senhaHash).toBe(antes.senhaHash);
  });

  it('token de usuário inativo; o token não é consumido', async () => {
    const usuario = await criarUsuario();
    const token = await emitirToken(usuario.id, 'redefinir_senha');
    await desativarUsuario(usuario.id);
    const resposta = await redefinir(novaApp(), token);
    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('token_invalido');
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
  });

  it('token de convite não redefine senha (e continua pendente)', async () => {
    const usuario = await criarUsuario();
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id, { status: 'convidado' });
    const token = await emitirToken(usuario.id, 'convite', { organizacaoId: empresa });
    const antes = await credenciaisDo(usuario.id);

    const resposta = await redefinir(novaApp(), token);

    expect(resposta.status).toBe(422);
    expect(codigo(resposta)).toBe('token_invalido');
    expect((await credenciaisDo(usuario.id)).senhaHash).toBe(antes.senhaHash);
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
  });
});

describe('POST /auth/redefinir-senha: senha fraca (422 senha_fraca, token preservado)', () => {
  it.each([
    ['curta', 'Ab3$xyz'],
    ['longa', `${'a'.repeat(200)}Z`],
    ['comum', 'Senha123'],
  ])('%s → 422 senha_fraca com o motivo; o token continua valendo', async (motivo, senha) => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const token = await emitirToken(usuario.id, 'redefinir_senha');

    const resposta = await redefinir(app, token, senha);

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta)).toMatchObject({ codigo: 'senha_fraca', detalhes: { motivo } });
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
    expect((await redefinir(app, token)).status).toBe(200);
  });

  it('senha acima do teto do corpo (1024) → 400, antes do service', async () => {
    const usuario = await criarUsuario();
    const token = await emitirToken(usuario.id, 'redefinir_senha');
    expect((await redefinir(novaApp(), token, 'a'.repeat(1025))).status).toBe(400);
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
  });

  it('campo desconhecido → 400', async () => {
    const resposta = await request(novaApp())
      .post(`${PREFIXO}/redefinir-senha`)
      .send({ token: 'A'.repeat(43), senha: SENHA_NOVA, usuarioId: 'x' });
    expect(resposta.status).toBe(400);
  });
});

describe('POST /auth/redefinir-senha: sucesso', () => {
  it('200 {senhaAlterada:true}: a senha nova entra, a antiga não; token consumido; sem cookie', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const token = await emitirToken(usuario.id, 'redefinir_senha');

    const resposta = await redefinir(app, token);

    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ dados: { senhaAlterada: true } });
    expect(resposta.headers['cache-control']).toBe('no-store');
    expect(resposta.headers['set-cookie']).toBeUndefined();
    const { senhaHash } = await credenciaisDo(usuario.id);
    expect(await hasher.confere(senhaHash, SENHA_NOVA)).toBe(true);
    expect((await tokenPeloClaro(token))?.usadoEm).not.toBeNull();
    expect((await tentarLogin(app, usuario.email, SENHA_NOVA)).status).toBe(200);
    expect((await tentarLogin(app, usuario.email, SENHA)).status).toBe(401);
  });

  it('D28: zera falhas_login e bloqueado_ate; a conta bloqueada entra logo depois', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    await gravarBloqueio(usuario.id, new Date(Date.now() + DEZ_MINUTOS), 3);
    const token = await emitirToken(usuario.id, 'redefinir_senha');

    expect((await redefinir(app, token)).status).toBe(200);

    expect(await estadoDoUsuario(usuario.id)).toMatchObject({ falhasLogin: 0, bloqueadoAte: null });
    expect((await tentarLogin(app, usuario.email, SENHA_NOVA)).status).toBe(200);
  });

  it('marca email_verificado_em (o link prova o e-mail)', async () => {
    const usuario = await criarUsuario();
    expect((await credenciaisDo(usuario.id)).emailVerificadoEm).toBeNull();
    const token = await emitirToken(usuario.id, 'redefinir_senha');
    expect((await redefinir(novaApp(), token)).status).toBe(200);
    expect((await credenciaisDo(usuario.id)).emailVerificadoEm).not.toBeNull();
  });

  it('revoga todas as sessões: os cookies antigos dão 401', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const primeira = await entrar(app, usuario.email);
    const segunda = await entrar(app, usuario.email);
    const token = await emitirToken(usuario.id, 'redefinir_senha');

    expect((await redefinir(app, token)).status).toBe(200);

    const sessoes = await sessoesDo(usuario.id);
    expect(sessoes).toHaveLength(2);
    expect(sessoes.every((sessao) => sessao.revogadaEm !== null)).toBe(true);
    expect((await lerMe(app, primeira.sid)).status).toBe(401);
    expect((await lerMe(app, segunda.sid)).status).toBe(401);
  });

  it('anula os outros links de redefinição pendentes, mas não o convite pendente', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id, { status: 'convidado' });
    const antigo = await emitirToken(usuario.id, 'redefinir_senha');
    const usado = await emitirToken(usuario.id, 'redefinir_senha');
    const convite = await emitirToken(usuario.id, 'convite', { organizacaoId: empresa });

    expect((await redefinir(app, usado)).status).toBe(200);

    expect((await tokenPeloClaro(antigo))?.usadoEm).not.toBeNull();
    expect((await tokenPeloClaro(convite))?.usadoEm).toBeNull();
    const repetido = await redefinir(app, antigo, 'Outra-Senha-Forte-77');
    expect(repetido.status).toBe(422);
    expect(codigo(repetido)).toBe('token_invalido');
  });

  it('auditoria auth.redefinir_senha sem empresa, com as sessões revogadas, sem senha nem token', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    await entrar(app, usuario.email);
    const token = await emitirToken(usuario.id, 'redefinir_senha');

    expect((await redefinir(app, token)).status).toBe(200);

    const auditorias = await auditoriasDo(usuario.id, 'auth.redefinir_senha');
    expect(auditorias).toHaveLength(1);
    expect(auditorias[0]).toMatchObject({
      organizacaoId: null,
      entidadeTipo: 'usuario',
      entidadeId: usuario.id,
      depois: { sessoesRevogadas: 1 },
    });
    expect(auditorias[0]?.requestId).not.toBeNull();
    const texto = JSON.stringify(auditorias);
    expect(texto).not.toContain(SENHA_NOVA);
    expect(texto).not.toContain(token);
  });

  it('o mesmo token de novo → 422 token_invalido e a senha fica a da primeira vez', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const token = await emitirToken(usuario.id, 'redefinir_senha');
    expect((await redefinir(app, token)).status).toBe(200);

    const repetida = await redefinir(app, token, 'Outra-Senha-Forte-77');

    expect(repetida.status).toBe(422);
    expect(codigo(repetida)).toBe('token_invalido');
    expect(await hasher.confere((await credenciaisDo(usuario.id)).senhaHash, SENHA_NOVA)).toBe(true);
  });

  it('corrida: o mesmo token em paralelo → um 200 e um 422 token_invalido; uma auditoria só', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const token = await emitirToken(usuario.id, 'redefinir_senha');

    const respostas = await Promise.all([
      redefinir(app, token, 'Senha-Corrida-Um-11'),
      redefinir(app, token, 'Senha-Corrida-Dois-22'),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 422]);
    const perdedora = respostas.find((r) => r.status === 422);
    expect(perdedora === undefined ? '' : codigo(perdedora)).toBe('token_invalido');
    expect(await auditoriasDo(usuario.id, 'auth.redefinir_senha')).toHaveLength(1);
  });
});

describe('D28: aviso de bloqueio (auth.conta_bloqueada no outbox)', () => {
  it('a 5ª falha publica o evento uma vez; as falhas durante o bloqueio não publicam; sempre 401', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();

    for (let i = 0; i < 4; i++) await tentarLogin(app, usuario.email, 'senha-errada');
    expect(await eventosDo(usuario.id, BLOQUEIO)).toEqual([]);

    const quinta = await tentarLogin(app, usuario.email, 'senha-errada');
    expect(quinta.status).toBe(401);
    expect(codigo(quinta)).toBe('credenciais_invalidas');
    const eventos = await eventosDo(usuario.id, BLOQUEIO);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      organizacaoId: null,
      agregadoTipo: 'usuario',
      agregadoId: usuario.id,
    });
    expect(eventos[0]?.payload).toEqual({ usuarioId: usuario.id });

    for (let i = 0; i < 3; i++) {
      const durante = await tentarLogin(app, usuario.email, 'senha-errada');
      expect(durante.status).toBe(401);
      expect(codigo(durante)).toBe('credenciais_invalidas');
    }
    expect(await eventosDo(usuario.id, BLOQUEIO)).toHaveLength(1);
  });

  it('a senha certa durante o bloqueio dá 401 e não publica', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    await gravarBloqueio(usuario.id, new Date(Date.now() + DEZ_MINUTOS), 0);
    const resposta = await tentarLogin(app, usuario.email);
    expect(resposta.status).toBe(401);
    expect(codigo(resposta)).toBe('credenciais_invalidas');
    expect(await eventosDo(usuario.id, BLOQUEIO)).toEqual([]);
  });

  it('conta de senha "!" (convidado) não soma falha nem publica', async () => {
    const app = novaApp();
    const usuario = await criarUsuario({ senhaHash: '!' });
    for (let i = 0; i < 5; i++) await tentarLogin(app, usuario.email, 'senha-errada');
    expect((await estadoDoUsuario(usuario.id)).falhasLogin).toBe(0);
    expect(await eventosDo(usuario.id, BLOQUEIO)).toEqual([]);
  });
});

describe('E-mail de entrada com mais de 254 caracteres (EmailDeEntradaSchema)', () => {
  const longo = `${'a'.repeat(243)}@teste.local`;

  it('o caso de teste tem 255 caracteres e 254 seria aceito pelo tamanho', () => {
    expect(longo).toHaveLength(255);
  });

  it('esqueci-senha → 400', async () => {
    const resposta = await esqueci(novaApp(), { email: longo });
    expect(resposta.status).toBe(400);
    expect(resposta.headers['cache-control']).toBe('no-store');
  });

  it('login → 400 (antes de conferir credenciais)', async () => {
    const resposta = await tentarLogin(novaApp(), longo);
    expect(resposta.status).toBe(400);
  });

  it('com 254 caracteres o esqueci-senha responde 200 (limite exato)', async () => {
    const resposta = await esqueci(novaApp(), { email: `${'a'.repeat(242)}@teste.local` });
    expect(resposta.status).toBe(200);
  });
});
