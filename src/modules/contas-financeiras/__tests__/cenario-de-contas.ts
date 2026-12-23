import type { Express } from 'express';
import pg from 'pg';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import { banco, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { ContaFinanceiraSchema } from '../openapi/contas.respostas.js';

/**
 * Apoio dos testes de /contas (S3.6) no Postgres real. Cada teste cria a própria empresa
 * (`cenario` da equipe) e só olha as linhas dela.
 */

export const ROTA = '/api/v1/contas';

export const ContaResposta = z.object({ dados: ContaFinanceiraSchema.strict() }).strict();
export const ListaResposta = z.object({ dados: z.array(ContaFinanceiraSchema.strict()) }).strict();

export type Conta = z.infer<typeof ContaFinanceiraSchema>;

/** Corpo mínimo válido: caixa sem trio, saldo zero, corte no passado. */
export const CAIXA = {
  tipo: 'caixa',
  nome: 'Caixa da loja',
  saldoInicial: '0.00',
  dataSaldoInicial: '2026-12-01',
} as const;

export const TRIO = { bancoCodigo: '341', agencia: '1234', conta: '98765-4' } as const;

/** Banco com o trio e saldo de R$ 15.000,00. */
export const BANCO = { ...CAIXA, tipo: 'banco', nome: 'Itaú', saldoInicial: '15000.00', ...TRIO } as const;

export function escrita(teste: request.Test, sessao: SessaoWeb, chave?: string): request.Test {
  return teste
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', chave ?? novaChave('contas'));
}

export function leitura(teste: request.Test, sessao: SessaoWeb): request.Test {
  return teste.set('Cookie', `sid=${sessao.sid}`).set('X-CSRF-Token', sessao.csrf);
}

export async function criar(app: Express, sessao: SessaoWeb, corpo: object): Promise<Response> {
  return escrita(request(app).post(ROTA), sessao).send(corpo);
}

/** PATCH pronto para o `.send(corpo)`. */
export function alterar(app: Express, sessao: SessaoWeb, id: string): request.Test {
  return escrita(request(app).patch(`${ROTA}/${id}`), sessao);
}

export interface PedidoDeAcao {
  readonly id: string;
  readonly acao: 'ativar' | 'desativar';
  readonly versao: number;
}

export async function agir(app: Express, sessao: SessaoWeb, pedido: PedidoDeAcao): Promise<Response> {
  return escrita(request(app).post(`${ROTA}/${pedido.id}/${pedido.acao}`), sessao).send({
    versao: pedido.versao,
  });
}

export async function obter(app: Express, sessao: SessaoWeb, id: string): Promise<Response> {
  return leitura(request(app).get(`${ROTA}/${id}`), sessao);
}

export async function listar(app: Express, sessao: SessaoWeb, query: object = {}): Promise<Response> {
  return leitura(request(app).get(ROTA).query(query), sessao);
}

export function contaDe(resposta: Response): Conta {
  return ContaResposta.parse(resposta.body).dados;
}

export async function criada(app: Express, sessao: SessaoWeb, corpo: object = CAIXA): Promise<Conta> {
  const resposta = await criar(app, sessao, corpo);
  if (resposta.status !== 201) {
    throw new Error(`criar conta: ${String(resposta.status)} ${JSON.stringify(resposta.body)}`);
  }
  return contaDe(resposta);
}

export interface LinhaDaConta {
  readonly saldo_inicial: string;
  readonly saldo_atual: string;
  readonly data_saldo_inicial: string;
  readonly versao: number;
  readonly ativo: boolean;
}

/** A linha gravada, com dinheiro e data como texto (exatos). */
export async function linhaDa(id: string): Promise<LinhaDaConta> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<LinhaDaConta[]>`
      SELECT saldo_inicial::text AS saldo_inicial, saldo_atual::text AS saldo_atual,
             data_saldo_inicial::text AS data_saldo_inicial, versao, ativo
        FROM contas_financeiras WHERE id = ${id}::uuid`,
  );
  if (linha === undefined) throw new Error('conta não gravada');
  return linha;
}

/**
 * Simula o livro (S6): soma `delta` ao `saldo_atual` sem movimentação. Pelo dono do schema: a aplicação não
 * grava a coluna (S6.2).
 */
export async function moverSaldoAtual(id: string, delta: string): Promise<void> {
  const dono = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });
  await dono.connect();
  try {
    await dono.query(`update contas_financeiras set saldo_atual = saldo_atual + $2::numeric where id = $1`, [
      id,
      delta,
    ]);
  } finally {
    await dono.end();
  }
}

export interface LinhaDeAuditoria {
  readonly acao: string;
  readonly antes: unknown;
  readonly depois: unknown;
}

export async function auditoriasDa(id: string): Promise<LinhaDeAuditoria[]> {
  return banco.comSistema(
    async (tx) => tx.$queryRaw<LinhaDeAuditoria[]>`
      SELECT acao, antes, depois FROM auditoria_logs
       WHERE entidade_tipo = 'conta' AND entidade_id = ${id}::uuid ORDER BY created_at, id`,
  );
}

/** Quantas contas a empresa tem (prova de que a recusa não gravou). */
export async function contasDaEmpresa(organizacaoId: string): Promise<number> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM contas_financeiras WHERE organizacao_id = ${organizacaoId}::uuid`,
  );
  return linha?.total ?? 0;
}

/** Ações da auditoria da empresa (todas as entidades), em ordem. */
export async function acoesAuditadasDaEmpresa(organizacaoId: string): Promise<string[]> {
  const linhas = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ acao: string }[]>`
      SELECT acao FROM auditoria_logs WHERE organizacao_id = ${organizacaoId}::uuid ORDER BY created_at, id`,
  );
  return linhas.map((linha) => linha.acao);
}

/** Eventos de outbox da empresa (criar conta não publica nada no livro). */
export async function eventosDaEmpresa(organizacaoId: string): Promise<number> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM eventos_outbox WHERE organizacao_id = ${organizacaoId}::uuid`,
  );
  return linha?.total ?? 0;
}
