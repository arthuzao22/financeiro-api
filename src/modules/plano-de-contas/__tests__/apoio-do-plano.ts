import type { Express } from 'express';
import type { Response } from 'supertest';
import { expect } from 'vitest';
import { banco, erroDe, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import {
  categoriaDe,
  linhaDe,
  listarCategorias,
  listarLinhas,
  postar,
  type Categoria,
  type LinhaDre,
} from './cenario-de-plano-de-contas.js';

/**
 * Apoio das suítes de bordas da S3.5: índices por código, contagens direto no banco (para provar
 * que uma recusa não gravou nada) e o formato dos erros.
 */

/** As categorias da empresa indexadas por código (a listagem inteira). */
export async function categoriasPorCodigo(app: Express, sessao: SessaoWeb): Promise<Map<string, Categoria>> {
  const categorias = await listarCategorias(app, sessao);
  return new Map(categorias.map((categoria) => [categoria.codigo, categoria]));
}

/** As linhas da DRE da empresa indexadas por código. */
export async function linhasPorCodigo(app: Express, sessao: SessaoWeb): Promise<Map<string, LinhaDre>> {
  const linhas = await listarLinhas(app, sessao);
  return new Map(linhas.map((linha) => [linha.codigo, linha]));
}

/** O item do mapa ou erro (o plano copiado tem de ter o código). */
export function doCodigo<T>(mapa: ReadonlyMap<string, T>, codigo: string): T {
  const achado = mapa.get(codigo);
  if (achado === undefined) throw new Error(`código ${codigo} não encontrado`);
  return achado;
}

interface Contagem {
  readonly total: number;
}

/** Quantas categorias a empresa tem no banco (ativas e inativas). */
export async function categoriasNoBanco(organizacaoId: string): Promise<number> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<Contagem[]>`
      SELECT count(*)::int AS total FROM categorias WHERE organizacao_id = ${organizacaoId}::uuid`,
  );
  return linha?.total ?? 0;
}

/** Quantas linhas da DRE a empresa tem no banco. */
export async function linhasNoBanco(organizacaoId: string): Promise<number> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<Contagem[]>`
      SELECT count(*)::int AS total FROM linhas_dre WHERE organizacao_id = ${organizacaoId}::uuid`,
  );
  return linha?.total ?? 0;
}

/** Quantos registros de auditoria do plano (categoria e linha_dre) a empresa tem. */
export async function auditoriasDoPlano(organizacaoId: string): Promise<number> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<Contagem[]>`
      SELECT count(*)::int AS total FROM auditoria_logs
       WHERE organizacao_id = ${organizacaoId}::uuid AND entidade_tipo IN ('categoria', 'linha_dre')`,
  );
  return linha?.total ?? 0;
}

/** A resposta é o erro esperado (status e código). */
export function esperarErro(resposta: Response, esperado: { status: number; codigo: string }): void {
  expect({ status: resposta.status, codigo: erroDe(resposta).codigo }).toEqual(esperado);
}

/** 422 com o código da regra. */
export function esperarRegra(resposta: Response, codigo: string): void {
  esperarErro(resposta, { status: 422, codigo });
}

/** Cria a categoria e devolve o DTO (falha se não for 201). */
export async function categoriaCriada(app: Express, sessao: SessaoWeb, corpo: object): Promise<Categoria> {
  const resposta = await postar(app, sessao, { caminho: '/categorias', corpo });
  if (resposta.status !== 201) {
    throw new Error(`criar categoria: ${String(resposta.status)} ${JSON.stringify(resposta.body)}`);
  }
  return categoriaDe(resposta);
}

/** Ação de categoria (`/categorias/:id/<acao>`) com o corpo. */
export async function agirNaCategoria(
  app: Express,
  sessao: SessaoWeb,
  pedido: { id: string; acao: string; corpo: object },
): Promise<Response> {
  return postar(app, sessao, { caminho: `/categorias/${pedido.id}/${pedido.acao}`, corpo: pedido.corpo });
}

/** Ação de linha da DRE (`/dre/estrutura/:id/<acao>`) com o corpo. */
export async function agirNaLinha(
  app: Express,
  sessao: SessaoWeb,
  pedido: { id: string; acao: string; corpo: object },
): Promise<Response> {
  return postar(app, sessao, { caminho: `/dre/estrutura/${pedido.id}/${pedido.acao}`, corpo: pedido.corpo });
}

/** Uma linha `soma` nova (sem categorias), na ordem dada. */
export async function linhaSomaCriada(
  app: Express,
  sessao: SessaoWeb,
  linha: { codigo: string; ordem: number },
): Promise<LinhaDre> {
  const corpo = { ...linha, nome: `Linha ${linha.codigo}`, tipo: 'soma', sinal: 'negativo' };
  const resposta = await postar(app, sessao, { caminho: '/dre/estrutura', corpo });
  if (resposta.status !== 201) throw new Error(`criar linha: ${String(resposta.status)}`);
  return linhaDe(resposta);
}
