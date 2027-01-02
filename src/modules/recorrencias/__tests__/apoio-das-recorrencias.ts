import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import type { SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import type { Referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import { RecorrenciaSchema, ResumoDaRecorrenciaSchema } from '../openapi/recorrencias.respostas.js';

// Apoio dos testes de /recorrencias (S8.3). O app usa o relógio real: as datas contam de hoje.

export const ROTA = '/api/v1/recorrencias';
export type Recorrencia = z.infer<typeof RecorrenciaSchema>;

export const HOJE = DataDeNegocio.hoje(new Date());
/** O dia 10 do mês que vem. */
export const INICIO = HOJE.somarMeses(1).noDia(10);
export const texto = (data: DataDeNegocio): string => data.paraTexto();

/** R$ 1.500,00 todo dia 10, numa categoria. */
export const corpoMinimo = (ref: Referencias): Record<string, unknown> => ({
  tipo: 'pagar',
  pessoaId: ref.pessoaId,
  descricao: 'Aluguel',
  rateio: [{ categoriaId: ref.categorias[0], percentual: '100' }],
  valor: '1500.00',
  frequencia: 'mensal',
  inicio: texto(INICIO),
});

export async function criar(
  app: Express,
  sessao: SessaoWeb,
  pedido: { readonly corpo: object; readonly chave?: string },
): Promise<Response> {
  return request(app)
    .post(ROTA)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', pedido.chave ?? novaChave('recorrencias'))
    .send(pedido.corpo);
}

export const ler = async (app: Express, sessao: SessaoWeb, url = ''): Promise<Response> =>
  request(app).get(`${ROTA}${url}`).set('Cookie', `sid=${sessao.sid}`);

const Uma = z.object({ dados: RecorrenciaSchema.strict() }).strict();
const Lista = z
  .object({
    dados: z.array(ResumoDaRecorrenciaSchema.strict()),
    meta: z.object({ proximoCursor: z.string().nullable() }),
  })
  .strict();

export function recorrenciaDe(resposta: Response): Recorrencia {
  if (!resposta.ok) throw new Error(JSON.stringify(resposta.body));
  return Uma.parse(resposta.body).dados;
}

export function listaDe(resposta: Response): z.infer<typeof Lista> {
  if (!resposta.ok) throw new Error(JSON.stringify(resposta.body));
  return Lista.parse(resposta.body);
}

export interface Gravadas {
  readonly recorrencias: number;
  readonly auditorias: number;
}

/** O que a criação deixou na empresa. */
export async function gravadasDa(organizacaoId: string): Promise<Gravadas | undefined> {
  const { rows } = await dono.query<Gravadas & Record<string, unknown>>(
    `select (select count(*)::int from recorrencias where organizacao_id = $1) as recorrencias,
            (select count(*)::int from auditoria_logs
              where organizacao_id = $1 and entidade_tipo = 'recorrencia') as auditorias`,
    [organizacaoId],
  );
  return rows[0];
}

export async function auditoriasDa(id: string): Promise<unknown[]> {
  const { rows } = await dono.query<Record<string, unknown>>(
    `select acao, usuario_id as usuario, antes, depois from auditoria_logs
      where entidade_tipo = 'recorrencia' and entidade_id = $1 order by created_at, id`,
    [id],
  );
  return rows;
}
