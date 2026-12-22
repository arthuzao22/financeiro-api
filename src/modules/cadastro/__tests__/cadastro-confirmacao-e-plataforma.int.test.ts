// S2.5 · autocadastro (D38), do link à aprovação no Postgres real: tokens vencidos, reutilizados
// ou de outra finalidade; senha fraca sem consumir o link; refazer o cadastro sem confirmar
// (reenvio e link antigo anulado); a plataforma aprova (a pessoa entra na empresa) ou rejeita
// (o documento fica livre); a notificação dos admins não se repete.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  banco,
  encerrarTudo,
  erroDe,
  MeResposta,
  novaApp,
  type SessaoWeb,
  tentarLogin,
  trocar,
  valorDoCookie,
} from '../../auth/__tests__/cenario-de-auth.js';
import {
  aceitar,
  credenciaisDo,
  emitirToken,
  redefinir,
  SENHA_NOVA,
  tokenDoTexto,
  tokenPeloClaro,
} from '../../auth/__tests__/cenario-de-senha.js';
import {
  criarAdmin,
  desativarUsuario,
  encerrarDono,
  entrarComoAdmin,
} from '../../plataforma/__tests__/cenario-de-plataforma.js';
import {
  cadastrar,
  cadastroDoEmail,
  type Cadastrado,
  cnpjNovo,
  confirmar,
  corpoDoCadastro,
  emailDoCadastro,
  empresasComDocumento,
  montarWorkerDoCadastro,
  notificacoesDaEmpresa,
} from './cenario-de-cadastro.js';

const worker = montarWorkerDoCadastro();

let app: Express;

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

async function cadastroNovo(
  documento: string = cnpjNovo(),
): Promise<{ email: string; cadastro: Cadastrado }> {
  const email = emailDoCadastro();
  expect((await cadastrar(app, corpoDoCadastro({ email, documento }))).status).toBe(202);
  return { email, cadastro: definido(await cadastroDoEmail(email)) };
}

async function tokenDaVerificacao(usuarioId: string): Promise<string> {
  return tokenDoTexto(definido(await worker.verificacao.preparar(usuarioId)).texto);
}

async function cadastroConfirmado(): Promise<{ email: string; cadastro: Cadastrado }> {
  const novo = await cadastroNovo();
  const resposta = await confirmar(app, {
    token: await tokenDaVerificacao(novo.cadastro.usuarioId),
    senha: SENHA_NOVA,
  });
  expect(resposta.status).toBe(200);
  return novo;
}

/** Login com a senha da confirmação: sessão com o CSRF. */
async function entrarNoCadastro(email: string): Promise<SessaoWeb> {
  const resposta = await tentarLogin(app, email, SENHA_NOVA);
  expect(resposta.status).toBe(200);
  const me = MeResposta.parse(resposta.body).dados;
  return { sid: valorDoCookie(resposta, 'sid'), csrf: me.csrfToken, me };
}

async function lerOrganizacao(sid: string): Promise<Response> {
  return request(app).get('/api/v1/organizacao').set('Cookie', `sid=${sid}`);
}

function esperarTokenInvalido(resposta: Response): void {
  expect(resposta.status).toBe(422);
  expect(erroDe(resposta).codigo).toBe('token_invalido');
}

describe('POST /cadastro/confirmar: o link (S2.5)', () => {
  it('token vencido → 422 token_invalido; o e-mail segue não verificado e o login segue recusado', async () => {
    const { email, cadastro } = await cadastroNovo();
    const token = await emitirToken(cadastro.usuarioId, 'verificar_email', { minutos: -1 });
    esperarTokenInvalido(await confirmar(app, { token, senha: SENHA_NOVA }));
    expect((await credenciaisDo(cadastro.usuarioId)).emailVerificadoEm).toBeNull();
    expect((await tentarLogin(app, email, SENHA_NOVA)).status).toBe(401);
  });

  it('token reutilizado → 422 token_invalido; a senha do primeiro uso não muda', async () => {
    const { email, cadastro } = await cadastroNovo();
    const token = await tokenDaVerificacao(cadastro.usuarioId);
    expect((await confirmar(app, { token, senha: SENHA_NOVA })).status).toBe(200);
    esperarTokenInvalido(await confirmar(app, { token, senha: 'Outra-Senha-Forte-2026' }));
    expect((await tentarLogin(app, email, SENHA_NOVA)).status).toBe(200);
    expect((await tentarLogin(app, email, 'Outra-Senha-Forte-2026')).status).toBe(401);
  });

  it.each(['redefinir_senha', 'convite'] as const)(
    'token de %s no /cadastro/confirmar → 422 token_invalido, sem verificar o e-mail',
    async (finalidade) => {
      const { cadastro } = await cadastroNovo();
      const organizacaoId = finalidade === 'convite' ? cadastro.organizacaoId : null;
      const token = await emitirToken(cadastro.usuarioId, finalidade, { organizacaoId });
      esperarTokenInvalido(await confirmar(app, { token, senha: SENHA_NOVA }));
      expect((await credenciaisDo(cadastro.usuarioId)).emailVerificadoEm).toBeNull();
      expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
    },
  );

  it('o link verificar_email não serve para redefinir a senha nem para aceitar convite', async () => {
    const { cadastro } = await cadastroNovo();
    const token = await tokenDaVerificacao(cadastro.usuarioId);
    esperarTokenInvalido(await redefinir(app, token));
    esperarTokenInvalido(await aceitar(app, token));
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
    expect((await confirmar(app, { token, senha: SENHA_NOVA })).status).toBe(200);
  });

  it('senha fraca → 422 senha_fraca sem consumir o token; o mesmo link confirma depois', async () => {
    const { cadastro } = await cadastroNovo();
    const token = await tokenDaVerificacao(cadastro.usuarioId);
    const fraca = await confirmar(app, { token, senha: '12345678' });
    expect(fraca.status).toBe(422);
    expect(erroDe(fraca).codigo).toBe('senha_fraca');
    expect((await tokenPeloClaro(token))?.usadoEm).toBeNull();
    expect((await credenciaisDo(cadastro.usuarioId)).emailVerificadoEm).toBeNull();
    expect((await confirmar(app, { token, senha: SENHA_NOVA })).status).toBe(200);
  });

  it('confirmado: login entra, /auth/me mostra o cadastro pendente e as rotas de empresa dão 403 sem_organizacao_ativa', async () => {
    const { email, cadastro } = await cadastroConfirmado();
    const sessao = await entrarNoCadastro(email);
    expect(sessao.me.organizacaoAtiva).toBeNull();
    expect(sessao.me.cadastrosEmAnalise).toEqual([
      { organizacaoId: cadastro.organizacaoId, nomeFantasia: 'Padaria Auto', status: 'pendente' },
    ]);
    for (const rota of ['/api/v1/organizacao', '/api/v1/equipe']) {
      const resposta = await request(app).get(rota).set('Cookie', `sid=${sessao.sid}`);
      expect(resposta.status).toBe(403);
      expect(erroDe(resposta).codigo).toBe('sem_organizacao_ativa');
    }
    // A empresa pendente não aparece para a troca (caracterização: 404, como empresa sem vínculo).
    expect((await trocar(app, sessao, cadastro.organizacaoId)).status).toBe(404);
  });
});

describe('Refazer o cadastro sem confirmar (S2.5)', () => {
  it('conta com cadastro pendente: o aviso reenvia a verificação e o link antigo deixa de valer', async () => {
    const { email, cadastro } = await cadastroNovo();
    const antigo = await tokenDaVerificacao(cadastro.usuarioId);
    expect((await cadastrar(app, corpoDoCadastro({ email }))).status).toBe(202);
    const reenvio = definido(await worker.contaExistente.preparar(cadastro.usuarioId));
    const novo = tokenDoTexto(reenvio.texto);
    expect(novo).not.toBe(antigo);
    esperarTokenInvalido(await confirmar(app, { token: antigo, senha: SENHA_NOVA }));
    expect((await confirmar(app, { token: novo, senha: SENHA_NOVA })).status).toBe(200);
  });

  it('conta já confirmada: o aviso de conta existente não traz link de verificação', async () => {
    const { email, cadastro } = await cadastroConfirmado();
    expect((await cadastrar(app, corpoDoCadastro({ email }))).status).toBe(202);
    const aviso = definido(await worker.contaExistente.preparar(cadastro.usuarioId));
    expect(aviso.texto).not.toContain('/confirmar-cadastro');
  });
});

interface Admin {
  readonly id: string;
  readonly sessao: SessaoWeb;
}

async function adminLogado(): Promise<Admin> {
  const admin = await criarAdmin();
  return { id: admin.id, sessao: await entrarComoAdmin(app, admin.email) };
}

async function decidir(admin: Admin, organizacaoId: string, acao: 'aprovar' | 'rejeitar'): Promise<Response> {
  const corpo =
    acao === 'aprovar' ? { versao: 1 } : { versao: 1, justificativa: 'Documento não confere com o site.' };
  return request(app)
    .post(`/api/v1/plataforma/organizacoes/${organizacaoId}/${acao}`)
    .set('Cookie', `sid=${admin.sessao.sid}`)
    .set('X-CSRF-Token', admin.sessao.csrf)
    .set('Idempotency-Key', `chave-${novoUuidV7()}`)
    .send(corpo);
}

describe('Plataforma e o autocadastro (S2.5)', () => {
  it('aprovar sem confirmação → 422 cadastro_nao_confirmado e a empresa segue pendente', async () => {
    const admin = await adminLogado();
    const { email, cadastro } = await cadastroNovo();
    const recusada = await decidir(admin, cadastro.organizacaoId, 'aprovar');
    expect(recusada.status).toBe(422);
    expect(erroDe(recusada).codigo).toBe('cadastro_nao_confirmado');
    expect((await cadastroDoEmail(email))?.status).toBe('pendente');
  });

  it('confirmado e aprovado → 200; a sessão aberta troca para a empresa e um login novo também acessa /organizacao', async () => {
    const admin = await adminLogado();
    const { email, cadastro } = await cadastroConfirmado();
    const antes = await entrarNoCadastro(email);
    const aprovada = await decidir(admin, cadastro.organizacaoId, 'aprovar');
    expect(aprovada.status).toBe(200);
    expect(aprovada.body).toMatchObject({ dados: { status: 'ativa', cadastroConfirmado: true } });
    expect((await trocar(app, antes, cadastro.organizacaoId)).status).toBe(200);
    expect((await lerOrganizacao(antes.sid)).status).toBe(200);
    const depois = await entrarNoCadastro(email);
    expect(depois.me.cadastrosEmAnalise).toEqual([]);
    if (depois.me.organizacaoAtiva === null) {
      expect((await trocar(app, depois, cadastro.organizacaoId)).status).toBe(200);
    }
    expect((await lerOrganizacao(depois.sid)).status).toBe(200);
  });

  it('rejeitado → o mesmo documento pode ser cadastrado de novo (índice parcial)', async () => {
    const admin = await adminLogado();
    const documento = cnpjNovo();
    const { cadastro } = await cadastroNovo(documento);
    expect((await decidir(admin, cadastro.organizacaoId, 'rejeitar')).status).toBe(200);
    const segundo = await cadastroNovo(documento);
    expect(segundo.cadastro.organizacaoId).not.toBe(cadastro.organizacaoId);
    expect(segundo.cadastro.status).toBe('pendente');
    expect(await empresasComDocumento(documento)).toBe(2);
  });
});

describe('Notificação de cadastro confirmado (S2.5)', () => {
  async function admins(): Promise<{ ativos: string[]; inativo: string }> {
    const [a, b, c] = await Promise.all([criarAdmin(), criarAdmin(), criarAdmin()]);
    await desativarUsuario(definido(c).id);
    return { ativos: [definido(a).id, definido(b).id], inativo: definido(c).id };
  }

  async function porAdmin(organizacaoId: string, ids: readonly string[]): Promise<number[]> {
    const notificacoes = await notificacoesDaEmpresa(organizacaoId);
    return ids.map((id) => notificacoes.filter((n) => n.usuarioId === id).length);
  }

  it('uma notificação para cada admin ativo; o inativo não recebe; repetir a entrega não duplica', async () => {
    const { ativos, inativo } = await admins();
    const { cadastro } = await cadastroConfirmado();
    const dados = { organizacaoId: cadastro.organizacaoId, usuarioId: cadastro.usuarioId };
    await worker.notificar.executar(dados);
    await worker.notificar.executar(dados);
    expect(await porAdmin(cadastro.organizacaoId, ativos)).toEqual([1, 1]);
    expect(await porAdmin(cadastro.organizacaoId, [inativo])).toEqual([0]);
  });

  it('grava a empresa cadastrada como chave de deduplicação, sem prefixo, e mantém organizacaoId', async () => {
    const { ativos } = await admins();
    const { cadastro } = await cadastroConfirmado();
    const dados = { organizacaoId: cadastro.organizacaoId, usuarioId: cadastro.usuarioId };
    await worker.notificar.executar(dados);
    const gravada = await banco.comSistema(async (tx) =>
      tx.notificacao.findFirst({ where: { usuarioId: { in: [...ativos] } }, select: { dados: true } }),
    );
    expect(gravada?.dados).toEqual({ ...dados, deduplicacao: cadastro.organizacaoId });
  });

  it('duas entregas simultâneas do mesmo evento não duplicam', async () => {
    const { ativos } = await admins();
    const { cadastro } = await cadastroConfirmado();
    const dados = { organizacaoId: cadastro.organizacaoId, usuarioId: cadastro.usuarioId };
    await Promise.all([worker.notificar.executar(dados), worker.notificar.executar(dados)]);
    expect(await porAdmin(cadastro.organizacaoId, ativos)).toEqual([1, 1]);
  });

  it('empresa que já saiu de pendente (aprovada) não gera notificação', async () => {
    const admin = await adminLogado();
    const { cadastro } = await cadastroConfirmado();
    expect((await decidir(admin, cadastro.organizacaoId, 'aprovar')).status).toBe(200);
    await worker.notificar.executar({ organizacaoId: cadastro.organizacaoId, usuarioId: cadastro.usuarioId });
    expect(await notificacoesDaEmpresa(cadastro.organizacaoId)).toEqual([]);
  });
});
