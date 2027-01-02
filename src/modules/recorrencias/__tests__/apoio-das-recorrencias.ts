import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { comoApp, dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  type Alvo,
  gerar,
  type Geracao,
  mudando,
  sessaoDe,
  SISTEMA,
} from '../../../infra/db/__tests__/cenario-de-recorrencias.js';
import { erroDe, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import type { Referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  RecorrenciaRetomadaSchema,
  RecorrenciaSchema,
  ResumoDaRecorrenciaSchema,
  TituloGeradoSchema,
} from '../openapi/recorrencias.respostas.js';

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

// Mudanças numa recorrência existente (S8.3b).

export interface Mudanca {
  readonly metodo: 'patch' | 'post';
  /** Depois de `/recorrencias`. */
  readonly url: string;
  readonly corpo: object;
  readonly chave?: string;
}

export async function mudar(app: Express, sessao: SessaoWeb, mudanca: Mudanca): Promise<Response> {
  const url = `${ROTA}${mudanca.url}`;
  const pedido = mudanca.metodo === 'patch' ? request(app).patch(url) : request(app).post(url);
  return pedido
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', mudanca.chave ?? novaChave('recorrencias'))
    .send(mudanca.corpo);
}

/** O status, o código e os detalhes da recusa. */
export function recusaDe(resposta: Response): [number, string, unknown] {
  const { codigo, detalhes } = erroDe(resposta);
  return [resposta.status, codigo, detalhes];
}

/** A recorrência mínima, com trocas no corpo. */
export const criada = async (app: Express, ref: Referencias, troca: object = {}): Promise<Recorrencia> =>
  recorrenciaDe(await criar(app, ref.sessao, { corpo: { ...corpoMinimo(ref), ...troca } }));

/** Para os apoios do banco: gerar título, bloquear e confirmar. */
export const noBanco = (ref: Referencias, id: string): Alvo => ({
  e: {
    organizacaoId: ref.empresa,
    usuarioId: ref.usuarioId,
    pessoaId: ref.pessoaId,
    categoriaId: ref.categorias[0],
    contaId: ref.contaId,
  },
  id,
});

/** Como o job: o título da data, e a próxima um mês depois. Devolve o id do título. */
export async function gerarEm(
  alvo: Alvo,
  data: DataDeNegocio,
  titulo: Geracao['titulo'] = {},
): Promise<string> {
  const geracao = { data: texto(data), proxima: texto(data.somarMeses(1)), titulo };
  return z.string().parse(await gerar(alvo, geracao));
}

export interface PorBaixo {
  readonly editores: string[];
  readonly bloqueio: string | null;
  readonly confirmadaPor: string | null;
  readonly justificativa: string | null;
}

/** O que a API não mostra. */
export async function porBaixoDe(id: string): Promise<PorBaixo | undefined> {
  const { rows } = await dono.query<PorBaixo & Record<string, unknown>>(
    `select editores_sensiveis as editores, bloqueio_codigo as bloqueio,
            duplicidade_confirmada_por as "confirmadaPor", duplicidade_justificativa as justificativa
       from recorrencias where id = $1`,
    [id],
  );
  return rows[0];
}

/** O job não gerou a próxima data. Sobe a versão em 1. */
export async function bloquear({ id }: Alvo, codigo = 'possivel_duplicidade'): Promise<void> {
  await comoApp(SISTEMA, mudando(id, { bloqueio_codigo: codigo }));
}

/** O job bloqueou a próxima data, e a pessoa confirmou a duplicidade. Sobe a versão em 2. */
export async function bloquearEConfirmar({ e, id }: Alvo): Promise<void> {
  await bloquear({ e, id });
  const confirmacao = {
    duplicidade_confirmada_por: e.usuarioId,
    duplicidade_justificativa: 'São dois contratos',
  };
  await comoApp(sessaoDe(e), mudando(id, confirmacao));
}

// Estados, próxima data e títulos gerados (S8.3c).

const Retomada = z.object({ dados: RecorrenciaRetomadaSchema.strict() }).strict();
const Titulos = z
  .object({
    dados: z.array(TituloGeradoSchema.strict()),
    meta: z.object({ proximoCursor: z.string().nullable() }),
  })
  .strict();

export function retomadaDe(resposta: Response): z.infer<typeof RecorrenciaRetomadaSchema> {
  if (!resposta.ok) throw new Error(JSON.stringify(resposta.body));
  return Retomada.parse(resposta.body).dados;
}

export function titulosDe(resposta: Response): z.infer<typeof Titulos> {
  if (!resposta.ok) throw new Error(JSON.stringify(resposta.body));
  return Titulos.parse(resposta.body);
}

export type AcaoNaRota =
  | 'pausar'
  | 'retomar'
  | 'cancelar'
  | 'pular'
  | 'confirmar-duplicidade'
  | 'gerar-atrasadas'
  | 'pular-atrasadas';

/** `POST /recorrencias/:id/<acao>`, por quem criou o cenário. */
export const agindo =
  (app: Express, { sessao }: Pick<Referencias, 'sessao'>) =>
  async (id: string, acao: AcaoNaRota, corpo: object): Promise<Response> =>
    mudar(app, sessao, { metodo: 'post', url: `/${id}/${acao}`, corpo });
