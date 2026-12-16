import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { banco, erroDe, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { CentroCustoSchema } from '../openapi/centros-de-custo.respostas.js';

/**
 * Cenários da S3.7 (/centros-custo) no Postgres real. Cada teste cria a própria empresa (sem plano:
 * centros de custo não dependem dele) e só olha linhas dela.
 */

export const ROTA_CENTROS = '/api/v1/centros-custo';

export const CentroResposta = z.object({ dados: CentroCustoSchema.strict() }).strict();
export const CentrosResposta = z.object({ dados: z.array(CentroCustoSchema.strict()) }).strict();
export type Centro = z.infer<typeof CentroCustoSchema>;

export function escrita(teste: request.Test, sessao: SessaoWeb, chave?: string): request.Test {
  return teste
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', chave ?? novaChave('centros'));
}

export function leitura(teste: request.Test, sessao: SessaoWeb): request.Test {
  return teste.set('Cookie', `sid=${sessao.sid}`).set('X-CSRF-Token', sessao.csrf);
}

/** `POST /centros-custo` com o corpo. */
export async function postarCentro(app: Express, sessao: SessaoWeb, corpo: object): Promise<Response> {
  return escrita(request(app).post(ROTA_CENTROS), sessao).send(corpo);
}

/** Cria o centro e devolve o DTO (falha se não for 201). */
export async function centroCriado(
  app: Express,
  sessao: SessaoWeb,
  corpo: { codigo: string; nome?: string; paiId?: string | null },
): Promise<Centro> {
  const resposta = await postarCentro(app, sessao, {
    codigo: corpo.codigo,
    nome: corpo.nome ?? `Centro ${corpo.codigo}`,
    paiId: corpo.paiId ?? null,
  });
  if (resposta.status !== 201) {
    throw new Error(`criar centro: ${String(resposta.status)} ${JSON.stringify(resposta.body)}`);
  }
  return centroDe(resposta);
}

/** `PATCH /centros-custo/:id`. */
export async function alterarCentro(
  app: Express,
  sessao: SessaoWeb,
  pedido: { id: string; corpo: object },
): Promise<Response> {
  return escrita(request(app).patch(`${ROTA_CENTROS}/${pedido.id}`), sessao).send(pedido.corpo);
}

/** `POST /centros-custo/:id/<acao>` (mover, desativar, ativar). */
export async function agirNoCentro(
  app: Express,
  sessao: SessaoWeb,
  pedido: { id: string; acao: 'mover' | 'desativar' | 'ativar'; corpo: object },
): Promise<Response> {
  return escrita(request(app).post(`${ROTA_CENTROS}/${pedido.id}/${pedido.acao}`), sessao).send(pedido.corpo);
}

export async function listarCentros(app: Express, sessao: SessaoWeb, query: object = {}): Promise<Centro[]> {
  const resposta = await leitura(request(app).get(ROTA_CENTROS).query(query), sessao);
  if (resposta.status !== 200) throw new Error(`listar centros: ${String(resposta.status)}`);
  return CentrosResposta.parse(resposta.body).dados;
}

/** O centro do código, pela listagem. */
export async function centroDoCodigo(app: Express, sessao: SessaoWeb, codigo: string): Promise<Centro> {
  const achado = (await listarCentros(app, sessao)).find((centro) => centro.codigo === codigo);
  if (achado === undefined) throw new Error(`centro ${codigo} não encontrado`);
  return achado;
}

export function centroDe(resposta: Response): Centro {
  return CentroResposta.parse(resposta.body).dados;
}

/** Status e código do erro. */
export function esperarErro(resposta: Response, esperado: { status: number; codigo: string }): void {
  expect({ status: resposta.status, codigo: erroDe(resposta).codigo }).toEqual(esperado);
}

/** 422 com o código da regra. */
export function esperarRegra(resposta: Response, codigo: string): void {
  esperarErro(resposta, { status: 422, codigo });
}

export interface LinhaDeAuditoria {
  readonly acao: string;
  readonly antes: unknown;
  readonly depois: unknown;
}

/** Auditoria do centro de custo, na ordem. */
export async function auditoriasDoCentro(id: string): Promise<LinhaDeAuditoria[]> {
  return banco.comSistema(
    async (tx) => tx.$queryRaw<LinhaDeAuditoria[]>`
      SELECT acao, antes, depois FROM auditoria_logs
       WHERE entidade_tipo = 'centro_custo' AND entidade_id = ${id}::uuid ORDER BY created_at, id`,
  );
}

/** Quantas auditorias de centro de custo a empresa tem. */
export async function auditoriasDosCentros(organizacaoId: string): Promise<number> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM auditoria_logs
       WHERE entidade_tipo = 'centro_custo' AND organizacao_id = ${organizacaoId}::uuid`,
  );
  return linha?.total ?? 0;
}

/** Quantos centros de custo a empresa tem no banco (ativos e inativos). */
export async function centrosNoBanco(organizacaoId: string): Promise<number> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM centros_custo WHERE organizacao_id = ${organizacaoId}::uuid`,
  );
  return linha?.total ?? 0;
}

/** Centro gravado direto pelo sistema (sem auditoria); devolve o id. */
export async function inserirCentro(
  organizacaoId: string,
  dados: { codigo: string; paiId?: string | null; ativo?: boolean },
): Promise<string> {
  const id = novoUuidV7();
  await banco.comSistema(
    async (tx) => tx.$executeRaw`
      INSERT INTO centros_custo (id, organizacao_id, codigo, nome, pai_id, ativo)
      VALUES (${id}::uuid, ${organizacaoId}::uuid, ${dados.codigo}, ${`Centro ${dados.codigo}`},
              ${dados.paiId ?? null}::uuid, ${dados.ativo ?? true})`,
  );
  return id;
}

/** Cadeia n1 → n2 → … → nN gravada direto; devolve os ids na ordem (o último é o mais fundo). */
export async function inserirCadeia(organizacaoId: string, tamanho: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 1; i <= tamanho; i += 1) {
    ids.push(await inserirCentro(organizacaoId, { codigo: `n${String(i)}`, paiId: ids.at(-1) ?? null }));
  }
  return ids;
}
