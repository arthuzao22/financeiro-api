import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import { montarCopiaDoModelo } from '../../../composicao/plano-de-contas.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { banco, criarEmpresa, entrar, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { CategoriaSchema, LinhaDreSchema } from '../openapi/plano-de-contas.respostas.js';

/**
 * Cenários da S3.5 (/categorias e /dre/estrutura) no Postgres real. Cada teste cria a própria
 * empresa, com o plano copiado do modelo Zanart (12 linhas, 82 categorias, 11 funções), e só olha
 * linhas dela.
 */

export const ROTA_CATEGORIAS = '/api/v1/categorias';
export const ROTA_ESTRUTURA = '/api/v1/dre/estrutura';

export const CategoriaResposta = z.object({ dados: CategoriaSchema.strict() }).strict();
export const CategoriasResposta = z.object({ dados: z.array(CategoriaSchema.strict()) }).strict();
export const LinhaResposta = z.object({ dados: LinhaDreSchema.strict() }).strict();
export const LinhasResposta = z.object({ dados: z.array(LinhaDreSchema.strict()) }).strict();

export type Categoria = z.infer<typeof CategoriaSchema>;
export type LinhaDre = z.infer<typeof LinhaDreSchema>;

export interface CenarioDoPlano {
  readonly empresa: string;
  readonly usuarioId: string;
  readonly sessao: SessaoWeb;
}

/** Copia o modelo para a empresa, como a plataforma faz ao criar ou aprovar (S3.3). */
export async function copiarPlano(organizacaoId: string): Promise<void> {
  await banco.comSistema(async (tx) =>
    montarCopiaDoModelo().copiarPara(tx, { organizacaoId, usuarioId: null, origem: null }),
  );
}

/** Empresa ativa com o plano copiado e um membro do papel dado (padrão: admin da empresa) com sessão. */
export async function cenarioComPlano(app: Express, papel: Papel = 'admin_empresa'): Promise<CenarioDoPlano> {
  const empresa = await criarEmpresa({ nome: 'Plano' });
  await copiarPlano(empresa);
  const membro = await criarMembro(empresa, { papel });
  return { empresa, usuarioId: membro.usuarioId, sessao: await entrar(app, membro.email) };
}

export function escrita(teste: request.Test, sessao: SessaoWeb, chave?: string): request.Test {
  return teste
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', chave ?? novaChave('plano'));
}

export function leitura(teste: request.Test, sessao: SessaoWeb): request.Test {
  return teste.set('Cookie', `sid=${sessao.sid}`).set('X-CSRF-Token', sessao.csrf);
}

/** `POST` no caminho (relativo a /api/v1) com o corpo. */
export async function postar(
  app: Express,
  sessao: SessaoWeb,
  pedido: { caminho: string; corpo: object },
): Promise<Response> {
  return escrita(request(app).post(`/api/v1${pedido.caminho}`), sessao).send(pedido.corpo);
}

/** `PATCH` no caminho (relativo a /api/v1) com o corpo. */
export async function alterar(
  app: Express,
  sessao: SessaoWeb,
  pedido: { caminho: string; corpo: object },
): Promise<Response> {
  return escrita(request(app).patch(`/api/v1${pedido.caminho}`), sessao).send(pedido.corpo);
}

export async function listarCategorias(
  app: Express,
  sessao: SessaoWeb,
  query: object = {},
): Promise<Categoria[]> {
  const resposta = await leitura(request(app).get(ROTA_CATEGORIAS).query(query), sessao);
  if (resposta.status !== 200) throw new Error(`listar categorias: ${String(resposta.status)}`);
  return CategoriasResposta.parse(resposta.body).dados;
}

export async function listarLinhas(app: Express, sessao: SessaoWeb, query: object = {}): Promise<LinhaDre[]> {
  const resposta = await leitura(request(app).get(ROTA_ESTRUTURA).query(query), sessao);
  if (resposta.status !== 200) throw new Error(`listar linhas: ${String(resposta.status)}`);
  return LinhasResposta.parse(resposta.body).dados;
}

/** A categoria do código, pela listagem. */
export async function categoriaDoCodigo(app: Express, sessao: SessaoWeb, codigo: string): Promise<Categoria> {
  const achada = (await listarCategorias(app, sessao)).find((categoria) => categoria.codigo === codigo);
  if (achada === undefined) throw new Error(`categoria ${codigo} não encontrada`);
  return achada;
}

/** A linha da DRE do código, pela listagem. */
export async function linhaDoCodigo(app: Express, sessao: SessaoWeb, codigo: string): Promise<LinhaDre> {
  const achada = (await listarLinhas(app, sessao)).find((linha) => linha.codigo === codigo);
  if (achada === undefined) throw new Error(`linha ${codigo} não encontrada`);
  return achada;
}

export function categoriaDe(resposta: Response): Categoria {
  return CategoriaResposta.parse(resposta.body).dados;
}

export function linhaDe(resposta: Response): LinhaDre {
  return LinhaResposta.parse(resposta.body).dados;
}

export interface LinhaDeAuditoria {
  readonly acao: string;
  readonly antes: unknown;
  readonly depois: unknown;
}

/** Auditoria de uma categoria (`categoria`) ou linha da DRE (`linha_dre`), na ordem. */
export async function auditoriasDe(
  entidadeTipo: 'categoria' | 'linha_dre',
  id: string,
): Promise<LinhaDeAuditoria[]> {
  return banco.comSistema(
    async (tx) => tx.$queryRaw<LinhaDeAuditoria[]>`
      SELECT acao, antes, depois FROM auditoria_logs
       WHERE entidade_tipo = ${entidadeTipo} AND entidade_id = ${id}::uuid ORDER BY created_at, id`,
  );
}
