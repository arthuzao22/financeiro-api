// S2.9 · GET /plataforma/auditoria no Postgres real (D42): cada filtro, cursor por id sem repetir nem
// pular, nomes de quem fez e da empresa resolvidos em lote, empresa e usuário nulos, sem userAgent,
// 403 para quem não é admin e para o admin sem 2FA, e a leitura não é auditada. Os registros de teste
// levam um `entidade_tipo` próprio deste arquivo: nada conta linhas globais.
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
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import {
  criarAdmin,
  encerrarDono,
  entrarComoAdmin,
} from '../../plataforma/__tests__/cenario-de-plataforma.js';
import { RegistroDeAuditoriaSchema } from '../openapi/auditoria.respostas.js';

const ROTA = '/api/v1/plataforma/auditoria';
const ListaResposta = z
  .object({
    dados: z.array(RegistroDeAuditoriaSchema.strict()),
    meta: z.object({ proximoCursor: z.string().nullable() }).strict(),
  })
  .strict();
type Registro = z.infer<typeof RegistroDeAuditoriaSchema>;

const marca = novoUuidV7().slice(-12);
const TIPO = `teste_auditoria_${marca}`;
const ACAO_A = `teste.${marca}.criar`;
const ACAO_B = `teste.${marca}.editar`;
const ENTIDADE = novoUuidV7();
const NOME_DA_EMPRESA = `Auditada ${marca}`;

let app: Express;
let admin: SessaoWeb;
let adminId: string;
let empresaId: string;
let usuario: { readonly id: string; readonly email: string };

interface Semente {
  readonly organizacaoId: string | null;
  readonly usuarioId: string | null;
  readonly acao: string;
  readonly entidadeId: string | null;
  readonly acessoExcepcional: boolean;
  readonly createdAt: Date;
}

/** Cinco registros em ordem de id (e de data): o 1º é o mais antigo. */
function sementes(): Semente[] {
  const em = (dia: number): Date => new Date(Date.UTC(2026, 10, dia, 12));
  const base = { entidadeId: null, acessoExcepcional: false };
  return [
    {
      ...base,
      organizacaoId: empresaId,
      usuarioId: usuario.id,
      acao: ACAO_A,
      entidadeId: ENTIDADE,
      createdAt: em(1),
    },
    { ...base, organizacaoId: null, usuarioId: null, acao: ACAO_B, createdAt: em(2) },
    {
      ...base,
      organizacaoId: empresaId,
      usuarioId: null,
      acao: ACAO_B,
      acessoExcepcional: true,
      createdAt: em(3),
    },
    { ...base, organizacaoId: null, usuarioId: usuario.id, acao: ACAO_A, createdAt: em(4) },
    { ...base, organizacaoId: empresaId, usuarioId: usuario.id, acao: ACAO_B, createdAt: em(5) },
  ];
}

async function semear(): Promise<void> {
  for (const semente of sementes()) {
    await banco.comSistema(async (tx) =>
      tx.auditoriaLog.createMany({
        data: [{ ...semente, entidadeTipo: TIPO, userAgent: 'agente-secreto', requestId: `req-${marca}` }],
      }),
    );
  }
}

async function listar(consulta: string, sessao: SessaoWeb = admin): Promise<Response> {
  return request(app).get(`${ROTA}?${consulta}`).set('Cookie', `sid=${sessao.sid}`);
}

async function lista(consulta: string): Promise<z.infer<typeof ListaResposta>> {
  const resposta = await listar(consulta);
  expect(resposta.status).toBe(200);
  return ListaResposta.parse(resposta.body);
}

async function registros(consulta: string): Promise<Registro[]> {
  return (await lista(`entidadeTipo=${TIPO}&${consulta}`)).dados;
}

/** Posição (1 a 5, da mais antiga) de cada registro devolvido. */
async function posicoes(consulta: string): Promise<number[]> {
  const todos = await registros('');
  const idsAsc = todos.map((r) => r.id).reverse();
  return (await registros(consulta)).map((r) => idsAsc.indexOf(r.id) + 1);
}

async function auditoriasDoAdmin(): Promise<number> {
  return banco.comSistema(async (tx) => tx.auditoriaLog.count({ where: { usuarioId: adminId } }));
}

beforeAll(async () => {
  app = novaApp();
  const criado = await criarAdmin();
  adminId = criado.id;
  admin = await entrarComoAdmin(app, criado.email);
  empresaId = await criarEmpresa({ nome: NOME_DA_EMPRESA });
  usuario = await criarUsuario();
  await semear();
});

afterAll(async () => {
  await encerrarDono();
  await encerrarTudo();
});

describe('GET /plataforma/auditoria (S2.9)', () => {
  it('do mais recente para o mais antigo, com nomes resolvidos e sem userAgent', async () => {
    const todos = await registros('');
    expect(todos.map((r) => r.acao)).toEqual([ACAO_B, ACAO_A, ACAO_B, ACAO_B, ACAO_A]);
    const ids = todos.map((r) => BigInt(r.id));
    expect([...ids].sort((a, b) => (a > b ? -1 : 1))).toEqual(ids);
    expect(todos.at(-1)).toMatchObject({
      organizacao: { id: empresaId, nome: NOME_DA_EMPRESA },
      usuario: { id: usuario.id, nome: 'Usuário Teste', email: usuario.email },
      entidadeTipo: TIPO,
      entidadeId: ENTIDADE,
      acessoExcepcional: false,
      requestId: `req-${marca}`,
      criadoEm: '2026-11-01T12:00:00.000Z',
    });
    expect(JSON.stringify(todos)).not.toContain('agente-secreto');
  });

  it('empresa e usuário nulos (ação de sistema sem empresa)', async () => {
    const [segundo] = await registros('de=2026-11-02T00:00:00Z&ate=2026-11-02T23:59:59Z');
    expect(segundo).toMatchObject({ organizacao: null, usuario: null, entidadeId: null });
  });

  it.each([
    ['organizacaoId', (): string => `organizacaoId=${empresaId}`, [5, 3, 1]],
    ['usuarioId', (): string => `usuarioId=${usuario.id}`, [5, 4, 1]],
    ['acao exata', (): string => `acao=${ACAO_A}`, [4, 1]],
    ['entidadeId', (): string => `entidadeId=${ENTIDADE}`, [1]],
    ['acessoExcepcional=true', (): string => 'acessoExcepcional=true', [3]],
    ['acessoExcepcional=false', (): string => 'acessoExcepcional=false', [5, 4, 2, 1]],
    ['de (inclusive)', (): string => 'de=2026-11-04T12:00:00Z', [5, 4]],
    ['ate (inclusive)', (): string => 'ate=2026-11-02T12:00:00Z', [2, 1]],
    ['de e ate', (): string => 'de=2026-11-02T00:00:00Z&ate=2026-11-03T23:00:00Z', [3, 2]],
  ])('filtro %s', async (_nome, consulta, esperadas) => {
    expect(await posicoes(consulta())).toEqual(esperadas);
  });

  it('organizacaoId e usuarioId sem outro filtro só trazem os registros deles', async () => {
    const daEmpresa = (await lista(`organizacaoId=${empresaId}`)).dados;
    expect(daEmpresa.map((r) => r.organizacao?.id)).toEqual([empresaId, empresaId, empresaId]);
    const doUsuario = (await lista(`usuarioId=${usuario.id}`)).dados;
    expect(doUsuario.map((r) => r.usuario?.id)).toEqual([usuario.id, usuario.id, usuario.id]);
  });

  it('acao é exata: parte da ação não encontra nada', async () => {
    expect(await registros(`acao=teste.${marca}`)).toEqual([]);
  });

  it('cursor (id) sem repetir nem pular, até proximoCursor null', async () => {
    const todos = (await registros('')).map((r) => r.id);
    const vistos: string[] = [];
    let cursor: string | null = null;
    do {
      const pagina = await lista(
        `entidadeTipo=${TIPO}&limite=2${cursor === null ? '' : `&cursor=${cursor}`}`,
      );
      expect(pagina.dados.length).toBeLessThanOrEqual(2);
      vistos.push(...pagina.dados.map((r) => r.id));
      cursor = pagina.meta.proximoCursor;
    } while (cursor !== null);
    expect(vistos).toEqual(todos);
  });

  it('última página exata: proximoCursor null', async () => {
    expect((await lista(`entidadeTipo=${TIPO}&limite=5`)).meta.proximoCursor).toBeNull();
    expect((await lista(`entidadeTipo=${TIPO}&limite=4`)).meta.proximoCursor).not.toBeNull();
  });

  it('a leitura não é auditada', async () => {
    const antes = await auditoriasDoAdmin();
    await registros('');
    expect(await auditoriasDoAdmin()).toBe(antes);
  });

  it.each([
    ['campo desconhecido', 'userAgent=x'],
    ['limite acima de 200', 'limite=201'],
    ['cursor que não é id', 'cursor=abc'],
    ['de depois de ate', 'de=2026-11-02T00:00:00Z&ate=2026-11-01T00:00:00Z'],
  ])('400 validacao: %s', async (_nome, consulta) => {
    const resposta = await listar(consulta);
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });
});

describe('GET /plataforma/auditoria: acesso', () => {
  it('sem sessão → 401', async () => {
    const resposta = await request(app).get(ROTA);
    expect(resposta.status).toBe(401);
  });

  it('usuário comum → 403 somente_admin_plataforma', async () => {
    const resposta = await listar('', await entrar(app, (await criarUsuario()).email));
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('somente_admin_plataforma');
  });

  it('admin sem 2FA cadastrado → 403 segundo_fator_nao_cadastrado', async () => {
    const resposta = await listar('', await entrar(app, (await criarAdmin()).email));
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('segundo_fator_nao_cadastrado');
  });
});
