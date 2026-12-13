import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import { MARCADOR_SENHA_INUTILIZAVEL } from '../../../domain/autenticacao/politica-de-senha.js';
import type { FinalidadeTokenSenha } from '../../../domain/autenticacao/politica-de-token-senha.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { TokenOpaco } from '../../../infra/seguranca/token-opaco.js';
import { banco, criarUsuario, PREFIXO, type SessaoWeb, type UsuarioDeTeste } from './cenario-de-auth.js';

/**
 * Cenários da S1.4 (senha e convite) no Postgres real: tokens de link gravados direto (como o
 * worker e a S1.7 fariam), leitura do outbox, dos tokens e do estado do usuário em `comSistema`.
 */

export const SENHA_NOVA = 'Nova-Senha-Forte-2026';
const MINUTO = 60_000;

export interface OpcoesToken {
  readonly organizacaoId?: string | null;
  /** Minutos até vencer (negativo: já vencido). Padrão 30. */
  readonly minutos?: number;
  readonly usado?: boolean;
  /** Minutos desde a criação (padrão: 1 min antes de agora, ou antes do vencimento). */
  readonly criadoHa?: number;
}

/** Grava um token do link e devolve o token em claro (o que iria no e-mail). */
export async function emitirToken(
  usuarioId: string,
  finalidade: FinalidadeTokenSenha,
  opcoes: OpcoesToken = {},
): Promise<string> {
  const { token, hash } = TokenOpaco.gerar();
  const minutos = opcoes.minutos ?? 30;
  const agora = Date.now();
  const padrao = Math.min(agora, agora + minutos * MINUTO) - MINUTO;
  const createdAt = new Date(opcoes.criadoHa === undefined ? padrao : agora - opcoes.criadoHa * MINUTO);
  await banco.comSistema(async (tx) =>
    tx.tokenSenha.createMany({
      data: [
        {
          id: novoUuidV7(),
          usuarioId,
          organizacaoId: opcoes.organizacaoId ?? null,
          finalidade,
          tokenHash: hash,
          createdAt,
          expiraEm: new Date(agora + minutos * MINUTO),
          usadoEm: opcoes.usado === true ? new Date() : null,
        },
      ],
    }),
  );
  return token;
}

/** Usuário criado pelo convite: senha inutilizável ('!'). */
export async function criarConvidado(): Promise<UsuarioDeTeste> {
  return criarUsuario({ senhaHash: MARCADOR_SENHA_INUTILIZAVEL });
}

export interface LinhaToken {
  readonly finalidade: string;
  readonly tokenHash: string;
  readonly expiraEm: Date;
  readonly usadoEm: Date | null;
  readonly createdAt: Date;
  readonly organizacaoId: string | null;
}

const SELECAO_TOKEN = {
  finalidade: true,
  tokenHash: true,
  expiraEm: true,
  usadoEm: true,
  createdAt: true,
  organizacaoId: true,
} as const;

export async function tokensDo(usuarioId: string): Promise<LinhaToken[]> {
  return banco.comSistema(async (tx) =>
    tx.tokenSenha.findMany({
      where: { usuarioId },
      orderBy: { id: 'asc' },
      select: SELECAO_TOKEN,
    }),
  );
}

export async function tokenPeloClaro(token: string): Promise<LinhaToken | null> {
  return banco.comSistema(async (tx) =>
    tx.tokenSenha.findUnique({
      where: { tokenHash: TokenOpaco.hash(token) },
      select: SELECAO_TOKEN,
    }),
  );
}

export interface LinhaEvento {
  readonly id: bigint;
  readonly organizacaoId: string | null;
  readonly tipo: string;
  readonly agregadoTipo: string;
  readonly agregadoId: string;
  readonly payload: unknown;
}

export async function eventosDo(usuarioId: string, tipo?: string): Promise<LinhaEvento[]> {
  return banco.comSistema(async (tx) =>
    tx.eventoOutbox.findMany({
      where: { agregadoId: usuarioId, ...(tipo === undefined ? {} : { tipo }) },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        organizacaoId: true,
        tipo: true,
        agregadoTipo: true,
        agregadoId: true,
        payload: true,
      },
    }),
  );
}

export async function credenciaisDo(
  usuarioId: string,
): Promise<{ senhaHash: string; emailVerificadoEm: Date | null; ativo: boolean }> {
  return banco.comSistema(async (tx) =>
    tx.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
      select: { senhaHash: true, emailVerificadoEm: true, ativo: true },
    }),
  );
}

export async function statusDoVinculo(organizacaoId: string, usuarioId: string): Promise<string> {
  const vinculo = await banco.comSistema(async (tx) =>
    tx.organizacaoUsuario.findFirstOrThrow({ where: { organizacaoId, usuarioId }, select: { status: true } }),
  );
  return vinculo.status;
}

export async function desativarUsuario(usuarioId: string): Promise<void> {
  await banco.comSistema(async (tx) =>
    tx.usuario.updateMany({ where: { id: usuarioId }, data: { ativo: false } }),
  );
}

export async function esqueci(app: Express, corpo: object): Promise<Response> {
  return request(app).post(`${PREFIXO}/esqueci-senha`).send(corpo);
}

export async function redefinir(app: Express, token: string, senha: string = SENHA_NOVA): Promise<Response> {
  return request(app).post(`${PREFIXO}/redefinir-senha`).send({ token, senha });
}

export async function aceitar(app: Express, token: string, senha: string = SENHA_NOVA): Promise<Response> {
  return request(app).post(`${PREFIXO}/aceitar-convite`).send({ token, senha });
}

export interface PedidoDeAceiteLogado {
  readonly sessao: SessaoWeb;
  readonly token: string;
  readonly chave: string;
}

/** Aceite com sessão, CSRF e Idempotency-Key. */
export async function aceitarLogado(app: Express, pedido: PedidoDeAceiteLogado): Promise<Response> {
  const { sessao, token, chave } = pedido;
  return request(app)
    .post(`${PREFIXO}/aceitar-convite-logado`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', chave)
    .send({ token });
}

/** Chave de idempotência única por teste. */
export function novaChave(prefixo: string): string {
  return `${prefixo}-${novoUuidV7()}`;
}

export const ConviteAceitoResposta = z.object({
  dados: z.object({ conviteAceito: z.literal(true), organizacaoId: z.uuid() }).strict(),
});

/** O token do link no texto do e-mail. */
export function tokenDoTexto(texto: string): string {
  const link = /https?:\/\/\S+/.exec(texto)?.[0];
  if (link === undefined) throw new Error('e-mail sem link');
  const token = new URL(link).searchParams.get('token');
  if (token === null) throw new Error('link sem token');
  return token;
}
