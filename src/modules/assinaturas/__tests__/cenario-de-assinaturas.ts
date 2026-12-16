// S2.6 · cenário dos testes de integração das assinaturas da plataforma (D39): o cliente HTTP do
// admin da plataforma, os parsers das respostas pelo contrato e os ajustes diretos no banco que a
// API não oferece (plano inativo, grupo inativo), feitos em `comSistema` como a operação faria.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { banco, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import {
  AssinaturaDaOrganizacaoSchema,
  AssinaturaDaPlataformaSchema,
  AssinaturasDoTitularSchema,
} from '../openapi/assinaturas.respostas.js';

export const PLATAFORMA = '/api/v1/plataforma';
export const DA_ORGANIZACAO = '/api/v1/organizacao/assinatura';

export type AssinaturaLida = z.infer<typeof AssinaturaDaPlataformaSchema>;
export type HistoricoLido = z.infer<typeof AssinaturasDoTitularSchema>;
export type DaEmpresaLida = z.infer<typeof AssinaturaDaOrganizacaoSchema>;

const Assinatura = z.object({ dados: AssinaturaDaPlataformaSchema.strict() }).strict();
const Historico = z.object({ dados: AssinaturasDoTitularSchema.strict() }).strict();
const DaEmpresa = z.object({ dados: AssinaturaDaOrganizacaoSchema.strict() }).strict();

/** Hoje no fuso padrão das empresas de teste (`America/Sao_Paulo`). */
export function hoje(): DataDeNegocio {
  return DataDeNegocio.hoje(new Date(), 'America/Sao_Paulo');
}

/** Primeiro dia do mês seguinte ao de hoje. */
export function inicioDoProximoMes(): DataDeNegocio {
  return hoje().fimDoMes().somarDias(1);
}

export interface OpcoesDoPost {
  readonly chave?: string;
}

export interface PedidoDoPost extends OpcoesDoPost {
  readonly caminho: string;
  readonly corpo: object;
}

/** POST de escrita da plataforma com a sessão dada (CSRF + Idempotency-Key; chave nova por padrão). */
export function postar(app: Express, sessao: SessaoWeb, pedido: PedidoDoPost): request.Test {
  return request(app)
    .post(`${PLATAFORMA}${pedido.caminho}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', pedido.chave ?? `chave-${novoUuidV7()}`)
    .send(pedido.corpo);
}

/** A assinatura da resposta 200, validada pelo contrato. */
export function assinaturaDe(resposta: Response): AssinaturaLida {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return Assinatura.parse(resposta.body).dados;
}

export async function historicoDe(app: Express, admin: SessaoWeb, caminho: string): Promise<HistoricoLido> {
  const resposta = await request(app).get(`${PLATAFORMA}${caminho}`).set('Cookie', `sid=${admin.sid}`);
  expect(resposta.status).toBe(200);
  return Historico.parse(resposta.body).dados;
}

/** `GET /organizacao/assinatura` com a sessão de um usuário da empresa. */
export async function daEmpresa(app: Express, sessao: SessaoWeb): Promise<DaEmpresaLida> {
  const resposta = await request(app).get(DA_ORGANIZACAO).set('Cookie', `sid=${sessao.sid}`);
  expect(resposta.status).toBe(200);
  return DaEmpresa.parse(resposta.body).dados;
}

/** Desativa o plano (`ativo = false`), como o PATCH da plataforma faria. */
export async function desativarPlano(planoId: string): Promise<void> {
  await banco.comSistema(
    async (tx) => tx.$executeRaw`update planos set ativo = false where id = ${planoId}::uuid`,
  );
}

/** Marca o grupo como `inativo` (dissolvido): a API da S2.4b ainda não tem essa transição. */
export async function inativarGrupo(grupoId: string): Promise<void> {
  await banco.comSistema(
    async (tx) => tx.$executeRaw`update grupos_economicos set status = 'inativo' where id = ${grupoId}::uuid`,
  );
}

/** Módulos do plano lidos no banco (ordem alfabética). */
export async function modulosDoPlano(planoId: string): Promise<string[]> {
  const linhas = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ modulo: string }[]>`
      select modulo from plano_modulos where plano_id = ${planoId}::uuid order by modulo`,
  );
  return linhas.map((linha) => linha.modulo);
}

/**
 * Confere que as vigências do histórico (por `vigenteDe` decrescente) não se sobrepõem: cada uma
 * termina antes de a seguinte começar, e só a mais recente pode estar em aberto.
 */
export function semSobreposicao(historico: readonly AssinaturaLida[]): void {
  const crescente = [...historico].reverse();
  crescente.slice(1).forEach((atual, indice) => {
    const anterior = crescente[indice];
    expect(anterior?.vigenteAte).not.toBeNull();
    expect(String(anterior?.vigenteAte) < atual.vigenteDe).toBe(true);
  });
}
