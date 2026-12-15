import type { Express } from 'express';
import pg from 'pg';
import request from 'supertest';
import { z } from 'zod';
import { Totp } from '../../../domain/autenticacao/totp.js';
import { GeradorDeAleatoriosNode } from '../../../infra/cripto/gerador-de-aleatorios-node.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { TokenOpaco } from '../../../infra/seguranca/token-opaco.js';
import {
  banco,
  criarUsuario,
  entrar,
  PREFIXO,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';

/**
 * S2.3 · cenário do admin da plataforma para os testes de integração. `admin_plataforma` fica fora
 * do GRANT de UPDATE do papel da aplicação (a aplicação nunca promove nem rebaixa ninguém): o
 * rebaixamento é feito pelo dono do schema (`TEST_DATABASE_URL_MIGRACAO`), como a operação faria.
 */

export interface AdminDeTeste {
  readonly id: string;
  readonly email: string;
}

let dono: pg.Pool | undefined;

function poolDoDono(): pg.Pool {
  dono ??= new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });
  return dono;
}

/** Fecha a conexão do dono do schema, se foi aberta. Chame no `afterAll`. */
export async function encerrarDono(): Promise<void> {
  const pool = dono;
  dono = undefined;
  if (pool !== undefined) await pool.end();
}

/**
 * Admin da plataforma ativo, sem vínculo com empresa (como o do seed). Nasce em `comSistema`, com o
 * hash da senha de teste copiado de um usuário comum.
 */
export async function criarAdmin(): Promise<AdminDeTeste> {
  const molde = await criarUsuario();
  const id = novoUuidV7();
  const email = `admin-${id}@teste.local`;
  await banco.comSistema(async (tx) => {
    const { senhaHash } = await tx.usuario.findUniqueOrThrow({
      where: { id: molde.id },
      select: { senhaHash: true },
    });
    await tx.usuario.createMany({
      data: [{ id, nome: 'Admin Teste', email, senhaHash, adminPlataforma: true }],
    });
  });
  return { id, email };
}

/** Tira o papel de admin da plataforma (dono do schema: a aplicação não tem GRANT na coluna). */
export async function tirarAdminPlataforma(usuarioId: string): Promise<void> {
  await poolDoDono().query('update usuarios set admin_plataforma = false where id = $1', [usuarioId]);
}

/** Desativa a conta (`usuarios.ativo = false`), como a plataforma faria. */
export async function desativarUsuario(usuarioId: string): Promise<void> {
  await banco.comSistema(async (tx) =>
    tx.usuario.updateMany({ where: { id: usuarioId }, data: { ativo: false } }),
  );
}

/** O plano que cobre a assinatura (o `assinar` do cenário de auth cria um plano próprio). */
export async function planoDaAssinatura(assinaturaId: string): Promise<string> {
  const { planoId } = await banco.comSistema(async (tx) =>
    tx.assinaturaPlataforma.findUniqueOrThrow({ where: { id: assinaturaId }, select: { planoId: true } }),
  );
  return planoId;
}

const totp = new Totp(new GeradorDeAleatoriosNode());

const Situacao = z.object({ dados: z.object({ cadastrado: z.boolean() }) });
const Cadastro = z.object({ dados: z.object({ segredo: z.string() }) });

async function situacaoDoSegundoFator(app: Express, sessao: SessaoWeb): Promise<boolean> {
  const resposta = await request(app).get(`${PREFIXO}/segundo-fator`).set('Cookie', `sid=${sessao.sid}`);
  return Situacao.parse(resposta.body).dados.cadastrado;
}

function postar(app: Express, sessao: SessaoWeb, caminho: string): request.Test {
  return request(app)
    .post(`${PREFIXO}/segundo-fator${caminho}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf);
}

/** Cadastro pela API (cadastro + confirmar com o TOTP do passo atual): ativa e confirma a sessão. */
async function cadastrarSegundoFator(app: Express, sessao: SessaoWeb): Promise<void> {
  const cadastro = await postar(app, sessao, '/cadastro').send({});
  const { segredo } = Cadastro.parse(cadastro.body).dados;
  const codigo = totp.codigoNoPasso(segredo, totp.passoEm(new Date()));
  const confirmado = await postar(app, sessao, '/cadastro/confirmar').send({ codigo });
  if (confirmado.status !== 200) {
    throw new Error(`2FA não confirmou: ${String(confirmado.status)} ${JSON.stringify(confirmado.body)}`);
  }
}

/** Marca a sessão como confirmada, como o sistema faria (o `verificar` reusaria o mesmo passo). */
async function marcarSessaoConfirmada(sessao: SessaoWeb): Promise<void> {
  const tokenHash = TokenOpaco.hash(sessao.sid);
  await banco.comSistema(async (tx) =>
    tx.sessao.updateMany({
      where: { tokenHash, segundoFatorEm: null },
      data: { segundoFatorEm: new Date() },
    }),
  );
}

/**
 * S2.4a · o admin da plataforma precisa da sessão confirmada pelo 2FA. Sem cadastro: cadastra e
 * confirma pela API (a sessão sai confirmada). Já cadastrado (outro login do mesmo admin): marca a
 * sessão no banco.
 */
export async function confirmarSegundoFator(app: Express, sessao: SessaoWeb): Promise<void> {
  if (await situacaoDoSegundoFator(app, sessao)) {
    await marcarSessaoConfirmada(sessao);
    return;
  }
  await cadastrarSegundoFator(app, sessao);
}

/** Login do admin da plataforma com o 2FA já confirmado na sessão. */
export async function entrarComoAdmin(app: Express, email: string): Promise<SessaoWeb> {
  const sessao = await entrar(app, email);
  await confirmarSegundoFator(app, sessao);
  return sessao;
}
