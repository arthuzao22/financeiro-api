// S2.9 · suporte da plataforma no Postgres real (D42): POST /plataforma/suporte/:organizacaoId/{equipe,
// arquivos} (leitura com o motivo no corpo, CSRF, sem idempotência) com motivo obrigatório (RN-17), auditoria com acesso excepcional na mesma transação
// (RN-18), só a empresa pedida (o admin passa pela RLS: o filtro é explícito), arquivos só com
// metadados, cursor, 404 sem auditoria e 403 para quem não é admin ou está sem 2FA.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  banco,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  vincular,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { ArquivoDeSuporteSchema, MembroDeSuporteSchema } from '../openapi/plataforma-suporte.respostas.js';
import { criarAdmin, encerrarDono, entrarComoAdmin } from './cenario-de-plataforma.js';

const ROTA = '/api/v1/plataforma/suporte';
const MOTIVO = 'Chamado 123: cliente não vê a equipe';
const Meta = z.object({ proximoCursor: z.string().nullable() }).strict();
const EquipeResposta = z.object({ dados: z.array(MembroDeSuporteSchema.strict()), meta: Meta }).strict();
const ArquivosResposta = z.object({ dados: z.array(ArquivoDeSuporteSchema.strict()), meta: Meta }).strict();

let app: Express;
let admin: SessaoWeb;
let adminId: string;
let empresaA: string;
let empresaB: string;

async function criarArquivo(organizacaoId: string, confirmado: boolean): Promise<string> {
  const id = novoUuidV7();
  await banco.comSistema(async (tx) =>
    tx.arquivo.createMany({
      data: [
        {
          id,
          organizacaoId,
          chaveStorage: `org/${organizacaoId}/${id}`,
          mime: 'application/pdf',
          tamanhoBytes: 2048n,
          categoria: 'outro',
          confirmadoEm: confirmado ? new Date() : null,
        },
      ],
    }),
  );
  return id;
}

async function empresaCom(membros: number, arquivos: number): Promise<string> {
  const empresa = await criarEmpresa();
  for (let i = 0; i < membros; i += 1) await vincular(empresa, (await criarUsuario()).id);
  for (let i = 0; i < arquivos; i += 1) await criarArquivo(empresa, i === 0);
  return empresa;
}

async function vinculosDa(organizacaoId: string): Promise<string[]> {
  const vinculos = await banco.comSistema(async (tx) =>
    tx.organizacaoUsuario.findMany({ where: { organizacaoId }, select: { id: true } }),
  );
  return vinculos.map((v) => v.id).sort();
}

async function arquivosDa(organizacaoId: string): Promise<string[]> {
  const arquivos = await banco.comSistema(async (tx) =>
    tx.arquivo.findMany({ where: { organizacaoId }, select: { id: true } }),
  );
  return arquivos.map((a) => a.id).sort();
}

async function auditoriasDeSuporte(organizacaoId: string): Promise<{ acao: string; depois: unknown }[]> {
  return banco.comSistema(async (tx) =>
    tx.auditoriaLog.findMany({
      where: { usuarioId: adminId, organizacaoId, acao: { startsWith: 'plataforma.suporte.' } },
      orderBy: { id: 'asc' },
      select: { acao: true, depois: true },
    }),
  );
}

async function consultar(caminho: string, corpo: Record<string, unknown>, sessao = admin): Promise<Response> {
  return request(app)
    .post(`${ROTA}/${caminho}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .send(corpo);
}

beforeAll(async () => {
  app = novaApp();
  const criado = await criarAdmin();
  adminId = criado.id;
  admin = await entrarComoAdmin(app, criado.email);
  empresaA = await empresaCom(3, 2);
  empresaB = await empresaCom(2, 1);
});

afterAll(async () => {
  await encerrarDono();
  await encerrarTudo();
});

describe('POST /plataforma/suporte/:organizacaoId/equipe (S2.9)', () => {
  it('RN-18: só os vínculos da empresa pedida, com auditoria de acesso excepcional', async () => {
    const resposta = await consultar(`${empresaA}/equipe`, { motivo: `  ${MOTIVO}  ` });
    expect(resposta.status).toBe(200);
    const { dados, meta } = EquipeResposta.parse(resposta.body);
    expect(dados.map((m) => m.id).sort()).toEqual(await vinculosDa(empresaA));
    expect(meta.proximoCursor).toBeNull();
    expect(dados[0]).toMatchObject({ nome: 'Usuário Teste', papel: 'financeiro', status: 'ativo' });
    const linha = await banco.comSistema(async (tx) =>
      tx.auditoriaLog.findFirstOrThrow({
        where: { usuarioId: adminId, organizacaoId: empresaA, acao: 'plataforma.suporte.equipe' },
        orderBy: { id: 'desc' },
      }),
    );
    expect(linha).toMatchObject({
      acessoExcepcional: true,
      entidadeTipo: 'organizacao',
      entidadeId: empresaA,
      depois: { motivo: MOTIVO, filtros: { limite: 50, cursor: null } },
    });
  });

  it('a outra empresa nunca aparece', async () => {
    const resposta = await consultar(`${empresaB}/equipe`, { motivo: MOTIVO });
    const ids = EquipeResposta.parse(resposta.body).dados.map((m) => m.id);
    expect(ids.sort()).toEqual(await vinculosDa(empresaB));
    for (const id of await vinculosDa(empresaA)) expect(ids).not.toContain(id);
  });

  it('cursor sem repetir nem pular (uma auditoria por página)', async () => {
    const antes = (await auditoriasDeSuporte(empresaA)).length;
    const vistos: string[] = [];
    let cursor: string | null = null;
    do {
      const consulta: Record<string, string> = {
        motivo: MOTIVO,
        limite: '1',
        ...(cursor === null ? {} : { cursor }),
      };
      const pagina = EquipeResposta.parse((await consultar(`${empresaA}/equipe`, consulta)).body);
      vistos.push(...pagina.dados.map((m) => m.id));
      cursor = pagina.meta.proximoCursor;
    } while (cursor !== null);
    expect(vistos.sort()).toEqual(await vinculosDa(empresaA));
    expect((await auditoriasDeSuporte(empresaA)).length).toBe(antes + 3);
  });

  it('empresa em qualquer status é aceita (pendente, suspensa, rejeitada)', async () => {
    for (const status of ['pendente', 'suspensa', 'rejeitada'] as const) {
      const empresa = await criarEmpresa({ status });
      expect((await consultar(`${empresa}/equipe`, { motivo: MOTIVO })).status).toBe(200);
    }
  });
});

describe('POST /plataforma/suporte/:organizacaoId/arquivos (S2.9)', () => {
  it('só metadados (sem URL nem chave do storage), só da empresa pedida, auditado', async () => {
    const resposta = await consultar(`${empresaA}/arquivos`, { motivo: MOTIVO });
    expect(resposta.status).toBe(200);
    const { dados } = ArquivosResposta.parse(resposta.body);
    expect(dados.map((a) => a.id).sort()).toEqual(await arquivosDa(empresaA));
    expect(dados.map((a) => a.confirmado).sort()).toEqual([false, true]);
    expect(dados[0]).toMatchObject({ mime: 'application/pdf', tamanhoBytes: 2048, categoria: 'outro' });
    expect(JSON.stringify(dados)).not.toContain(`org/${empresaA}`);
    const ultima = (await auditoriasDeSuporte(empresaA)).at(-1);
    expect(ultima).toMatchObject({ acao: 'plataforma.suporte.arquivos', depois: { motivo: MOTIVO } });
  });

  it('a outra empresa nunca aparece', async () => {
    const ids = ArquivosResposta.parse(
      (await consultar(`${empresaB}/arquivos`, { motivo: MOTIVO })).body,
    ).dados;
    expect(ids.map((a) => a.id)).toEqual(await arquivosDa(empresaB));
  });
});

describe('POST /plataforma/suporte: motivo, CSRF, 404 e acesso', () => {
  it('sem X-CSRF-Token → 403 csrf_invalido e nada auditado', async () => {
    const antes = (await auditoriasDeSuporte(empresaA)).length;
    const resposta = await request(app)
      .post(`${ROTA}/${empresaA}/equipe`)
      .set('Cookie', `sid=${admin.sid}`)
      .send({ motivo: MOTIVO });
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('csrf_invalido');
    expect((await auditoriasDeSuporte(empresaA)).length).toBe(antes);
  });

  it('motivo na URL não é aceito: só no corpo', async () => {
    const resposta = await request(app)
      .post(`${ROTA}/${empresaA}/equipe?motivo=${encodeURIComponent(MOTIVO)}`)
      .set('Cookie', `sid=${admin.sid}`)
      .set('X-CSRF-Token', admin.csrf)
      .send({});
    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('justificativa_obrigatoria');
  });

  it('sem Idempotency-Key a leitura funciona (rota sem idempotência)', async () => {
    expect((await consultar(`${empresaA}/arquivos`, { motivo: MOTIVO })).status).toBe(200);
  });

  it.each([
    ['ausente', {}],
    ['curto', { motivo: 'curto' }],
    ['só espaços até 10', { motivo: '   nove   9  ' }],
  ])('RN-17: motivo %s → 422 justificativa_obrigatoria, nada auditado', async (_nome, consulta) => {
    const antes = (await auditoriasDeSuporte(empresaA)).length;
    const resposta = await consultar(`${empresaA}/equipe`, consulta);
    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('justificativa_obrigatoria');
    expect((await auditoriasDeSuporte(empresaA)).length).toBe(antes);
  });

  it.each([
    ['motivo acima de 500', { motivo: 'x'.repeat(501) }],
    ['campo desconhecido', { motivo: MOTIVO, url: 'sim' }],
    ['limite acima de 200', { motivo: MOTIVO, limite: 201 }],
  ])('%s → 400 validacao', async (_nome, consulta) => {
    const resposta = await consultar(`${empresaA}/arquivos`, consulta);
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });

  it('organizacaoId que não é uuid → 400', async () => {
    expect((await consultar('nao-uuid/equipe', { motivo: MOTIVO })).status).toBe(400);
  });

  it('empresa inexistente → 404 e nada auditado', async () => {
    const inexistente = novoUuidV7();
    const resposta = await consultar(`${inexistente}/arquivos`, { motivo: MOTIVO });
    expect(resposta.status).toBe(404);
    expect(erroDe(resposta).codigo).toBe('nao_encontrado');
    expect(await auditoriasDeSuporte(inexistente)).toEqual([]);
  });

  it('usuário comum (até admin da empresa) → 403 somente_admin_plataforma', async () => {
    const usuario = await criarUsuario();
    await vincular(empresaA, usuario.id, { papel: 'admin_empresa' });
    const resposta = await consultar(
      `${empresaA}/equipe`,
      { motivo: MOTIVO },
      await entrar(app, usuario.email),
    );
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('somente_admin_plataforma');
  });

  it('admin sem 2FA → 403 segundo_fator_nao_cadastrado', async () => {
    const sessao = await entrar(app, (await criarAdmin()).email);
    const resposta = await consultar(`${empresaA}/arquivos`, { motivo: MOTIVO }, sessao);
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('segundo_fator_nao_cadastrado');
  });
});
