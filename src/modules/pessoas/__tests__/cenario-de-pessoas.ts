import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import { banco, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { PessoaDetalhadaSchema, PessoaSchema } from '../openapi/pessoas.respostas.js';

/**
 * Cenários das bordas da S3.4 (/pessoas) no Postgres real. Cada teste cria a própria empresa
 * (`cenario` da equipe) e só conta linhas dela.
 */

export const ROTA = '/api/v1/pessoas';

export const PessoaResposta = z.object({ dados: PessoaSchema.strict() }).strict();
export const DetalhadaResposta = z.object({ dados: PessoaDetalhadaSchema.strict() }).strict();
export const ListaResposta = z
  .object({
    dados: z.array(PessoaSchema.strict()),
    meta: z.object({ proximoCursor: z.string().nullable() }).strict(),
  })
  .strict();

export type Pessoa = z.infer<typeof PessoaSchema>;
export type Lista = z.infer<typeof ListaResposta>;

export const CPF = '529.982.247-25';
export const CNPJ_ALFANUMERICO = '12.ABC.345/01DE-35';

/** Corpo mínimo válido (PF, cliente, sem documento). */
export const BASE = { tipoPessoa: 'pf', nome: 'Maria', ehCliente: true, ehFornecedor: false } as const;

export function escrita(teste: request.Test, sessao: SessaoWeb, chave?: string): request.Test {
  return teste
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', chave ?? novaChave('pessoas'));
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

export function pessoaDe(resposta: Response): Pessoa {
  return PessoaResposta.parse(resposta.body).dados;
}

export function listaDe(resposta: Response): Lista {
  return ListaResposta.parse(resposta.body);
}

export async function criada(app: Express, sessao: SessaoWeb, corpo: object = BASE): Promise<Pessoa> {
  const resposta = await criar(app, sessao, corpo);
  if (resposta.status !== 201) {
    throw new Error(`criar pessoa: ${String(resposta.status)} ${JSON.stringify(resposta.body)}`);
  }
  return pessoaDe(resposta);
}

export interface LinhaDaPessoa {
  readonly versao: number;
  readonly ativo: boolean;
  readonly dados_bancarios_cifrados: string | null;
  readonly updated_at: Date;
}

export async function linhaDa(id: string): Promise<LinhaDaPessoa> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<LinhaDaPessoa[]>`
      SELECT versao, ativo, dados_bancarios_cifrados, updated_at FROM pessoas WHERE id = ${id}::uuid`,
  );
  if (linha === undefined) throw new Error('pessoa não gravada');
  return linha;
}

export async function pessoasDaEmpresa(organizacaoId: string): Promise<number> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM pessoas WHERE organizacao_id = ${organizacaoId}::uuid`,
  );
  return linha?.total ?? 0;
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
       WHERE entidade_tipo = 'pessoa' AND entidade_id = ${id}::uuid ORDER BY created_at, id`,
  );
}

/** Tudo o que a auditoria da empresa guardou, como texto (para busca de vazamento). */
export async function auditoriaDaEmpresaComoTexto(organizacaoId: string): Promise<string> {
  const linhas = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ texto: string }[]>`
      SELECT row_to_json(a)::text AS texto FROM auditoria_logs a
       WHERE organizacao_id = ${organizacaoId}::uuid`,
  );
  return linhas.map((linha) => linha.texto).join('\n');
}

/** Todas as respostas guardadas pela idempotência para o usuário, como texto. */
export async function idempotenciaDoUsuarioComoTexto(
  usuarioId: string,
): Promise<{ linhas: number; texto: string }> {
  const linhas = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ texto: string }[]>`
      SELECT row_to_json(i)::text AS texto FROM idempotencia i WHERE usuario_id = ${usuarioId}::uuid`,
  );
  return { linhas: linhas.length, texto: linhas.map((linha) => linha.texto).join('\n') };
}

/** A coluna `resposta` da reserva de idempotência de uma chave (texto; `null` se não guardou). */
export async function respostaGuardada(usuarioId: string, chave: string): Promise<string | null> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ resposta: string | null }[]>`
      SELECT resposta::text AS resposta FROM idempotencia
       WHERE usuario_id = ${usuarioId}::uuid AND chave = ${chave}`,
  );
  if (linha === undefined) throw new Error('reserva de idempotência não gravada');
  return linha.resposta;
}

/** Copia o cifrado de uma pessoa para outra (formato válido, AAD de outra pessoa: não decifra). */
export async function copiarCifrado(deId: string, paraId: string): Promise<void> {
  await banco.comSistema(
    async (tx) => tx.$executeRaw`
      UPDATE pessoas SET dados_bancarios_cifrados =
             (SELECT dados_bancarios_cifrados FROM pessoas WHERE id = ${deId}::uuid)
       WHERE id = ${paraId}::uuid`,
  );
}

export async function observacoesDa(id: string): Promise<string | null> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ observacoes: string | null }[]>`
      SELECT observacoes FROM pessoas WHERE id = ${id}::uuid`,
  );
  if (linha === undefined) throw new Error('pessoa não gravada');
  return linha.observacoes;
}
