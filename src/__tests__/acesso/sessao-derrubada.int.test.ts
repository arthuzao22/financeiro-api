// S1.9 · usuário suspenso perde a sessão na hora (docs/03 S1.9, docs/04 P07, D32): a requisição
// SEGUINTE da mesma sessão já dá 401 em toda rota autenticada do contrato. Vale para o vínculo
// suspenso pela API, para o vínculo suspenso direto no banco e para a empresa fora de `ativa`.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import {
  banco,
  criarEmpresa,
  encerrarTudo,
  entrar,
  erroDe,
  mudarStatusDaEmpresa,
  novaApp,
  type SessaoWeb,
  type StatusEmpresa,
  suspenderVinculo,
  trocar,
} from '../../modules/auth/__tests__/cenario-de-auth.js';
import {
  cenario,
  criarMembro,
  gravarVinculo,
  type MembroDeTeste,
  reativar,
  suspender,
} from '../../modules/equipe/__tests__/cenario-de-equipe.js';
import {
  OrganizacaoResposta,
  ROTA as ROTA_ORGANIZACAO,
} from '../../modules/organizacoes/__tests__/cenario-de-organizacao.js';
import { chamar, rotasDoContrato } from './matriz-de-acesso.js';

afterAll(encerrarTudo);

const AUTENTICADAS = rotasDoContrato().filter((rota) => rota.autenticada);

/** Status e código de cada rota autenticada chamada com a sessão (CSRF certo, corpo mínimo). */
async function respostasDeTodas(app: Express, sessao: SessaoWeb): Promise<string[]> {
  const linhas: string[] = [];
  for (const rota of AUTENTICADAS) {
    const resposta = await chamar(app, rota, { credenciais: { sid: sessao.sid, csrf: sessao.csrf } });
    const codigo = resposta.status >= 400 ? erroDe(resposta).codigo : 'ok';
    linhas.push(`${rota.nome} ${String(resposta.status)} ${codigo}`);
  }
  return linhas;
}

function todas401(): string[] {
  return AUTENTICADAS.map((rota) => `${rota.nome} 401 sessao_invalida`);
}

/** Organização que a sessão lê em GET /organizacao (ou o status, se não for 200). */
async function organizacaoLida(app: Express, sessao: SessaoWeb): Promise<string> {
  const resposta = await request(app).get(ROTA_ORGANIZACAO).set('Cookie', `sid=${sessao.sid}`);
  if (resposta.status !== 200) return `status ${String(resposta.status)}`;
  return OrganizacaoResposta.parse(resposta.body).dados.id;
}

interface Cena {
  readonly app: Express;
  readonly empresa: string;
  readonly outra: string;
  readonly admin: SessaoWeb;
  readonly membro: MembroDeTeste;
  /** Sessão do membro com a empresa ativa = `empresa`. */
  readonly naEmpresa: SessaoWeb;
  /** Sessão do mesmo membro com a empresa ativa = `outra`. */
  readonly naOutra: SessaoWeb;
}

/** Admin e membro (admin_empresa, para alcançar toda rota) na empresa; o membro também em outra. */
async function montarCena(): Promise<Cena> {
  const app = novaApp();
  const { empresa, sessao: admin } = await cenario(app);
  const membro = await criarMembro(empresa, { papel: 'admin_empresa' });
  const outra = await criarEmpresa({ nome: 'Outra' });
  await gravarVinculo(outra, membro.usuarioId, { papel: 'admin_empresa' });
  const naEmpresa = await entrar(app, membro.email);
  const naOutra = await entrar(app, membro.email);
  expect((await trocar(app, naEmpresa, empresa)).status).toBe(200);
  expect((await trocar(app, naOutra, outra)).status).toBe(200);
  expect(await organizacaoLida(app, naEmpresa)).toBe(empresa);
  return { app, empresa, outra, admin, membro, naEmpresa, naOutra };
}

describe('S1.9 · vínculo suspenso pela API (POST /equipe/:id/suspender)', () => {
  it('a requisição seguinte da mesma sessão dá 401 sessao_invalida em toda rota autenticada', async () => {
    const cena = await montarCena();

    const suspensao = await suspender(cena.app, cena.membro.vinculoId, {
      sessao: cena.admin,
      corpo: { versao: 1 },
    });
    expect(suspensao.status).toBe(200);

    expect(await respostasDeTodas(cena.app, cena.naEmpresa)).toEqual(todas401());
  });

  it('a sessão do mesmo usuário em outra empresa continua funcionando', async () => {
    const cena = await montarCena();

    expect(
      (await suspender(cena.app, cena.membro.vinculoId, { sessao: cena.admin, corpo: { versao: 1 } })).status,
    ).toBe(200);

    expect(await organizacaoLida(cena.app, cena.naEmpresa)).toBe('status 401');
    expect(await organizacaoLida(cena.app, cena.naOutra)).toBe(cena.outra);
  });

  it('depois de reativar, a sessão revogada não volta: só um login novo entra', async () => {
    const cena = await montarCena();
    const pedido = { sessao: cena.admin };
    expect(
      (await suspender(cena.app, cena.membro.vinculoId, { ...pedido, corpo: { versao: 1 } })).status,
    ).toBe(200);

    expect(
      (await reativar(cena.app, cena.membro.vinculoId, { ...pedido, corpo: { versao: 2 } })).status,
    ).toBe(200);

    expect(await respostasDeTodas(cena.app, cena.naEmpresa)).toEqual(todas401());
    const nova = await entrar(cena.app, cena.membro.email);
    expect((await trocar(cena.app, nova, cena.empresa)).status).toBe(200);
    expect(await organizacaoLida(cena.app, nova)).toBe(cena.empresa);
  });
});

describe('S1.9 · vínculo suspenso direto no banco (sem revogar a sessão antes)', () => {
  it('a requisição seguinte já dá 401 e a sessão não volta quando o vínculo é reativado', async () => {
    const cena = await montarCena();

    await suspenderVinculo(cena.empresa, cena.membro.usuarioId);

    expect(await organizacaoLida(cena.app, cena.naEmpresa)).toBe('status 401');
    expect(await organizacaoLida(cena.app, cena.naOutra)).toBe(cena.outra);
    await gravarVinculoAtivo(cena);
    expect(await respostasDeTodas(cena.app, cena.naEmpresa)).toEqual(todas401());
  });
});

/** Volta o vínculo a `ativo` direto no banco (como a plataforma faria). */
async function gravarVinculoAtivo(cena: Cena): Promise<void> {
  await banco.comSistema(async (tx) =>
    tx.organizacaoUsuario.updateMany({
      where: { organizacaoId: cena.empresa, usuarioId: cena.membro.usuarioId },
      data: { status: 'ativo' },
    }),
  );
}

const FORA_DE_ATIVA: readonly StatusEmpresa[] = ['suspensa', 'pendente', 'rejeitada'];

describe('S1.9 · empresa fora de ativa (pela plataforma, comSistema)', () => {
  it.each(FORA_DE_ATIVA)(
    'empresa %s: a requisição seguinte do membro dá 401 em toda rota autenticada; a outra empresa segue',
    async (status) => {
      const cena = await montarCena();

      await mudarStatusDaEmpresa(cena.empresa, status);

      expect(await respostasDeTodas(cena.app, cena.naEmpresa)).toEqual(todas401());
      expect(await organizacaoLida(cena.app, cena.naOutra)).toBe(cena.outra);
    },
  );

  it('empresa reativada pela plataforma: a sessão derrubada não volta', async () => {
    const cena = await montarCena();
    await mudarStatusDaEmpresa(cena.empresa, 'suspensa');
    expect(await organizacaoLida(cena.app, cena.naEmpresa)).toBe('status 401');

    await mudarStatusDaEmpresa(cena.empresa, 'ativa');

    expect(await respostasDeTodas(cena.app, cena.naEmpresa)).toEqual(todas401());
  });
});
