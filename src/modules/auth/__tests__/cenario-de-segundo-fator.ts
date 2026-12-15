import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { Totp } from '../../../domain/autenticacao/totp.js';
import { GeradorDeAleatoriosNode } from '../../../infra/cripto/gerador-de-aleatorios-node.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { criarAdmin } from '../../plataforma/__tests__/cenario-de-plataforma.js';
import { banco, entrar, PREFIXO, type SessaoWeb } from './cenario-de-auth.js';

/**
 * S2.4a · cenários do 2FA (P-19, D36) para os testes de borda: chamadas às rotas
 * /auth/segundo-fator, o admin já cadastrado e leituras do banco em `comSistema` (cadastro,
 * idempotência e auditoria) para provar que o segredo e os códigos não vazam.
 */

export const totp = new Totp(new GeradorDeAleatoriosNode());
export const PLANOS = '/api/v1/plataforma/planos';

export const Situacao = z.object({
  dados: z.object({
    cadastrado: z.boolean(),
    ativadoEm: z.string().nullable(),
    codigosRestantes: z.number(),
    sessaoConfirmada: z.boolean(),
  }),
});
export const Cadastro = z.object({ dados: z.object({ segredo: z.string(), otpauthUri: z.string() }) });
export const Codigos = z.object({ dados: z.object({ codigosRecuperacao: z.array(z.string()) }) });
export const Verificado = z.object({
  dados: z.object({ sessaoConfirmada: z.literal(true), codigosRestantes: z.number() }),
});

export function postar(app: Express, sessao: SessaoWeb, caminho: string): request.Test {
  return request(app)
    .post(`${PREFIXO}/segundo-fator${caminho}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf);
}

export async function lerSituacao(app: Express, sessao: SessaoWeb): Promise<Response> {
  return request(app).get(`${PREFIXO}/segundo-fator`).set('Cookie', `sid=${sessao.sid}`);
}

export async function situacao(app: Express, sessao: SessaoWeb): Promise<z.infer<typeof Situacao>['dados']> {
  return Situacao.parse((await lerSituacao(app, sessao)).body).dados;
}

export async function planos(app: Express, sessao: SessaoWeb): Promise<Response> {
  return request(app).get(PLANOS).set('Cookie', `sid=${sessao.sid}`);
}

export const novaChave2fa = (): string => `2fa-${novoUuidV7()}`;

export interface PedidoDeVerificacao {
  readonly corpo: object;
}

/** `POST /verificar` sem `Idempotency-Key`: a rota não usa idempotência (revisão de segurança da S2.4a). */
export async function verificar(
  app: Express,
  sessao: SessaoWeb,
  pedido: PedidoDeVerificacao,
): Promise<Response> {
  return postar(app, sessao, '/verificar').send(pedido.corpo);
}

export const codigoNoPasso = (segredo: string, passo: number): string => totp.codigoNoPasso(segredo, passo);

export interface Cadastrado {
  readonly email: string;
  readonly id: string;
  readonly segredo: string;
  /** Passo usado na confirmação: o próximo código aceito é de um passo maior. */
  readonly passo: number;
  readonly codigos: readonly string[];
  readonly sessao: SessaoWeb;
}

/** Cadastro + confirmação pela API para um usuário já existente (admin ou não). */
export async function cadastrar(app: Express, usuario: { id: string; email: string }): Promise<Cadastrado> {
  const sessao = await entrar(app, usuario.email);
  const { segredo } = Cadastro.parse((await postar(app, sessao, '/cadastro').send({})).body).dados;
  const passo = totp.passoEm(new Date());
  const confirmado = await postar(app, sessao, '/cadastro/confirmar').send({
    codigo: codigoNoPasso(segredo, passo),
  });
  expect(confirmado.status).toBe(200);
  const { codigosRecuperacao } = Codigos.parse(confirmado.body).dados;
  return { ...usuario, segredo, passo, codigos: codigosRecuperacao, sessao };
}

export async function adminCadastrado(app: Express): Promise<Cadastrado> {
  return cadastrar(app, await criarAdmin());
}

export interface LinhaDoSegundoFator {
  readonly segredoCifrado: string;
  readonly ativadoEm: Date | null;
  readonly ultimoPasso: bigint | null;
  readonly codigosRecuperacaoHash: string[];
}

export async function linhaDoSegundoFator(usuarioId: string): Promise<LinhaDoSegundoFator | null> {
  return banco.comSistema(async (tx) =>
    tx.usuarioSegundoFator.findUnique({
      where: { usuarioId },
      select: { segredoCifrado: true, ativadoEm: true, ultimoPasso: true, codigosRecuperacaoHash: true },
    }),
  );
}

/** Todas as auditorias do usuário (como ator ou como entidade), com a ação e o antes/depois. */
export async function auditoriasDoUsuario(
  usuarioId: string,
): Promise<{ acao: string; antes: unknown; depois: unknown }[]> {
  return banco.comSistema(async (tx) =>
    tx.auditoriaLog.findMany({
      where: { OR: [{ usuarioId }, { entidadeId: usuarioId }] },
      orderBy: { id: 'asc' },
      select: { acao: true, antes: true, depois: true },
    }),
  );
}

export async function auditoriasCom(usuarioId: string, acao: string): Promise<unknown[]> {
  const todas = await auditoriasDoUsuario(usuarioId);
  return todas.filter((linha) => linha.acao === acao);
}

/** Linhas da tabela de idempotência do usuário (rota e resposta guardada). */
export async function idempotenciaDo(
  usuarioId: string,
): Promise<{ metodoRota: string; resposta: unknown }[]> {
  return banco.comSistema(async (tx) =>
    tx.idempotencia.findMany({ where: { usuarioId }, select: { metodoRota: true, resposta: true } }),
  );
}
