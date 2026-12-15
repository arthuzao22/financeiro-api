// S2.4a · 2FA do admin da plataforma (P-19, D35 b, D36): caminho feliz das rotas
// /auth/segundo-fator, o exigirSegundoFator nas rotas /plataforma e o reset pelo operador. Os
// cenários de borda completos ficam com o QA.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { montarScriptDeReset } from '../../../composicao/segundo-fator.js';
import { Env } from '../../../config/env.js';
import { Totp } from '../../../domain/autenticacao/totp.js';
import { GeradorDeAleatoriosNode } from '../../../infra/cripto/gerador-de-aleatorios-node.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { criarAdmin, encerrarDono } from '../../plataforma/__tests__/cenario-de-plataforma.js';
import {
  banco,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  lerMe,
  novaApp,
  PREFIXO,
  SEGREDO_COOKIE,
  type SessaoWeb,
} from './cenario-de-auth.js';

const totp = new Totp(new GeradorDeAleatoriosNode());
const PLANOS = '/api/v1/plataforma/planos';

let app: Express;

beforeAll(() => {
  app = novaApp();
});

afterAll(async () => {
  await encerrarDono();
  await encerrarTudo();
});

const Situacao = z.object({
  dados: z.object({
    cadastrado: z.boolean(),
    ativadoEm: z.string().nullable(),
    codigosRestantes: z.number(),
    sessaoConfirmada: z.boolean(),
  }),
});
const Cadastro = z.object({ dados: z.object({ segredo: z.string(), otpauthUri: z.string() }) });
const Codigos = z.object({ dados: z.object({ codigosRecuperacao: z.array(z.string()) }) });
const Verificado = z.object({
  dados: z.object({ sessaoConfirmada: z.literal(true), codigosRestantes: z.number() }),
});

function postar(alvo: Express, sessao: SessaoWeb, caminho: string): request.Test {
  return request(alvo)
    .post(`${PREFIXO}/segundo-fator${caminho}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf);
}

async function situacao(sessao: SessaoWeb): Promise<z.infer<typeof Situacao>['dados']> {
  const resposta = await request(app).get(`${PREFIXO}/segundo-fator`).set('Cookie', `sid=${sessao.sid}`);
  return Situacao.parse(resposta.body).dados;
}

async function planos(sessao: SessaoWeb): Promise<Response> {
  return request(app).get(PLANOS).set('Cookie', `sid=${sessao.sid}`);
}

async function verificar(sessao: SessaoWeb, corpo: object, alvo: Express = app): Promise<Response> {
  return postar(alvo, sessao, '/verificar').set('Idempotency-Key', `2fa-${novoUuidV7()}`).send(corpo);
}

const codigoNoPasso = (segredo: string, passo: number): string => totp.codigoNoPasso(segredo, passo);

interface AdminCadastrado {
  readonly email: string;
  readonly id: string;
  readonly segredo: string;
  /** Passo usado na confirmação: o próximo código aceito é de um passo maior. */
  readonly passo: number;
  readonly codigos: readonly string[];
  readonly sessao: SessaoWeb;
}

async function adminCadastrado(): Promise<AdminCadastrado> {
  const admin = await criarAdmin();
  const sessao = await entrar(app, admin.email);
  const { segredo } = Cadastro.parse((await postar(app, sessao, '/cadastro').send({})).body).dados;
  const passo = totp.passoEm(new Date());
  const confirmado = await postar(app, sessao, '/cadastro/confirmar').send({
    codigo: codigoNoPasso(segredo, passo),
  });
  expect(confirmado.status).toBe(200);
  const { codigosRecuperacao } = Codigos.parse(confirmado.body).dados;
  return { ...admin, segredo, passo, codigos: codigosRecuperacao, sessao };
}

async function auditoriasDo(usuarioId: string, acao: string): Promise<unknown[]> {
  return banco.comSistema(async (tx) =>
    tx.auditoriaLog.findMany({ where: { entidadeId: usuarioId, acao }, select: { depois: true } }),
  );
}

describe('S2.4a · cadastro e confirmação do 2FA', () => {
  it('admin sem 2FA: 403 segundo_fator_nao_cadastrado; cadastra, confirma e passa', async () => {
    const admin = await criarAdmin();
    const sessao = await entrar(app, admin.email);
    expect(await situacao(sessao)).toEqual({
      cadastrado: false,
      ativadoEm: null,
      codigosRestantes: 0,
      sessaoConfirmada: false,
    });
    expect(erroDe(await planos(sessao)).codigo).toBe('segundo_fator_nao_cadastrado');

    const cadastro = await postar(app, sessao, '/cadastro').send({});
    expect(cadastro.status).toBe(200);
    const { segredo, otpauthUri } = Cadastro.parse(cadastro.body).dados;
    expect(otpauthUri).toContain(`otpauth://totp/ZFlow:${encodeURIComponent(admin.email)}?secret=${segredo}`);

    const codigo = codigoNoPasso(segredo, totp.passoEm(new Date()));
    const confirmado = await postar(app, sessao, '/cadastro/confirmar').send({ codigo });
    expect(confirmado.status).toBe(200);
    const { codigosRecuperacao } = Codigos.parse(confirmado.body).dados;
    expect(new Set(codigosRecuperacao).size).toBe(10);

    expect((await planos(sessao)).status).toBe(200);
    expect(await situacao(sessao)).toMatchObject({
      cadastrado: true,
      codigosRestantes: 10,
      sessaoConfirmada: true,
    });
    const auditorias = JSON.stringify(await auditoriasDo(admin.id, 'auth.segundo_fator.cadastrado'));
    expect(auditorias).not.toBe('[]');
    expect(auditorias).not.toContain(segredo);
  });

  it('com o 2FA ativo: novo cadastro 409 segundo_fator_ja_ativo; confirmar 409 sem pendente', async () => {
    const admin = await adminCadastrado();
    const cadastro = await postar(app, admin.sessao, '/cadastro').send({});
    expect(cadastro.status).toBe(409);
    expect(erroDe(cadastro).codigo).toBe('segundo_fator_ja_ativo');
    const confirmar = await postar(app, admin.sessao, '/cadastro/confirmar').send({ codigo: '123456' });
    expect(confirmar.status).toBe(409);
    expect(erroDe(confirmar).codigo).toBe('segundo_fator_sem_cadastro_pendente');
  });

  it('código errado na confirmação: 422 codigo_invalido e auditoria da falha (sem o código)', async () => {
    const admin = await criarAdmin();
    const sessao = await entrar(app, admin.email);
    const { segredo } = Cadastro.parse((await postar(app, sessao, '/cadastro').send({})).body).dados;
    const errado = codigoNoPasso(segredo, totp.passoEm(new Date()) + 5);
    const resposta = await postar(app, sessao, '/cadastro/confirmar').send({ codigo: errado });
    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('codigo_invalido');
    const falhas = JSON.stringify(await auditoriasDo(admin.id, 'auth.segundo_fator.falha'));
    expect(falhas).toContain('confirmar_cadastro');
    expect(falhas).not.toContain(errado);
  });
});

describe('S2.4a · verificação da sessão', () => {
  it('nova sessão: 403 segundo_fator_exigido; TOTP repetido recusado; o seguinte confirma', async () => {
    const admin = await adminCadastrado();
    const sessao = await entrar(app, admin.email);
    expect(erroDe(await planos(sessao)).codigo).toBe('segundo_fator_exigido');

    const repetido = await verificar(sessao, { codigo: codigoNoPasso(admin.segredo, admin.passo) });
    expect(repetido.status).toBe(422);

    const novo = await verificar(sessao, { codigo: codigoNoPasso(admin.segredo, admin.passo + 1) });
    expect(novo.status).toBe(200);
    expect(Verificado.parse(novo.body).dados).toEqual({ sessaoConfirmada: true, codigosRestantes: 10 });
    expect((await planos(sessao)).status).toBe(200);
  });

  it('código de recuperação vale uma vez: confirma a sessão e sobra 9', async () => {
    const admin = await adminCadastrado();
    const [primeiro = ''] = admin.codigos;
    const sessao = await entrar(app, admin.email);
    const usado = await verificar(sessao, { codigoRecuperacao: primeiro.toUpperCase() });
    expect(usado.status).toBe(200);
    expect(Verificado.parse(usado.body).dados.codigosRestantes).toBe(9);
    expect(await auditoriasDo(admin.id, 'auth.segundo_fator.recuperacao_usada')).toHaveLength(1);

    const outra = await entrar(app, admin.email);
    const repetido = await verificar(outra, { codigoRecuperacao: primeiro });
    expect(repetido.status).toBe(422);
    expect(erroDe(await planos(outra)).codigo).toBe('segundo_fator_exigido');
  });

  it('regenerar com TOTP válido: 10 códigos novos e os antigos deixam de valer', async () => {
    const admin = await adminCadastrado();
    const resposta = await postar(app, admin.sessao, '/codigos-de-recuperacao').send({
      codigo: codigoNoPasso(admin.segredo, admin.passo + 1),
    });
    expect(resposta.status).toBe(200);
    const novos = Codigos.parse(resposta.body).dados.codigosRecuperacao;
    expect(novos).toHaveLength(10);
    expect(novos.filter((codigo) => admin.codigos.includes(codigo))).toEqual([]);

    const sessao = await entrar(app, admin.email);
    expect((await verificar(sessao, { codigoRecuperacao: admin.codigos[0] ?? '' })).status).toBe(422);
    expect((await verificar(sessao, { codigoRecuperacao: novos[0] ?? '' })).status).toBe(200);
  });

  it('6ª tentativa em 15 min do mesmo usuário → 429 limite_excedido', async () => {
    const isolado = novaApp();
    const admin = await adminCadastrado();
    const sessao = await entrar(isolado, admin.email);
    const status: number[] = [];
    for (let tentativa = 0; tentativa < 6; tentativa++) {
      status.push((await verificar(sessao, { codigoRecuperacao: 'zzzzz-zzzzz' }, isolado)).status);
    }
    expect(status).toEqual([422, 422, 422, 422, 422, 429]);
  });

  it('corpo com codigo e codigoRecuperacao juntos → 400 validacao', async () => {
    const admin = await adminCadastrado();
    const resposta = await verificar(admin.sessao, { codigo: '123456', codigoRecuperacao: 'abcde-fghjk' });
    expect(resposta.status).toBe(400);
  });
});

describe('S2.4a · reset pelo operador (plataforma:resetar-2fa)', () => {
  const env = Env.carregar({
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    LOG_LEVEL: 'silent',
    COOKIE_SEGREDO: SEGREDO_COOKIE,
  });

  it('reseta: cadastro volta a pendente, sessões revogadas e auditoria gravada', async () => {
    const admin = await adminCadastrado();
    const script = montarScriptDeReset(env);
    try {
      expect(await script.reset.resetar(admin.email.toUpperCase())).toEqual({
        resultado: 'resetado',
        sessoesRevogadas: 1,
      });
      const semCadastro = await criarUsuario();
      expect((await script.reset.resetar(semCadastro.email)).resultado).toBe('sem_cadastro');
      expect((await script.reset.resetar(`nao-existe-${novoUuidV7()}@teste.local`)).resultado).toBe(
        'usuario_inexistente',
      );
    } finally {
      await script.encerrar();
    }
    expect((await lerMe(app, admin.sessao.sid)).status).toBe(401);
    expect(await auditoriasDo(admin.id, 'auth.segundo_fator.resetado')).toHaveLength(1);
    const sessao = await entrar(app, admin.email);
    expect(await situacao(sessao)).toMatchObject({ cadastrado: false, sessaoConfirmada: false });
    expect(erroDe(await planos(sessao)).codigo).toBe('segundo_fator_nao_cadastrado');
  });
});
