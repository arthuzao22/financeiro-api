import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import {
  type NivelDoRetrato,
  porPessoas,
  ultimaSolicitacao,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { entrar, novaApp, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  criarMembro,
  type MembroDeTeste,
  type OpcoesDoMembro,
} from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  cenaDaAlcada,
  type CenaDaAlcada,
  lancarOk,
  regraNa,
} from '../../titulos/__tests__/apoio-de-alcada.js';
import { comVencimento } from '../../titulos/__tests__/apoio-de-edicao-com-alcada.js';
import {
  type Cena,
  editar,
  gravadoDo,
  ler,
  type Recusa,
  recusaDe,
} from '../../titulos/__tests__/apoio-de-edicao.js';
import { type Titulo, tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import { SolicitacaoDeAprovacaoSchema } from '../openapi/central-de-aprovacoes.respostas.js';

/**
 * Apoio de aprovar e rejeitar pela rota (S5.5b; RN-08, RN-09, RN-12, D60, D61, D64 n). Caio (administrador)
 * cria o título; Ana, Bia e Davi são aprovadores que também editam títulos. `recusada` prova em toda recusa
 * que título, parcelas, solicitações, decisões e auditoria não mudaram.
 */

export const MOTIVO = 'Valor acima do contrato';

const Resposta = z.object({ dados: SolicitacaoDeAprovacaoSchema.strict() }).strict();
export type Solicitacao = z.infer<typeof SolicitacaoDeAprovacaoSchema>;

export interface Pessoa {
  readonly usuarioId: string;
  readonly sessao: SessaoWeb;
}
export type Aprovadora = Pessoa & MembroDeTeste;

export interface Mesa extends CenaDaAlcada {
  readonly caio: Pessoa;
  readonly ana: Aprovadora;
  readonly bia: Aprovadora;
  readonly davi: Aprovadora;
  readonly regra: { readonly id: string; readonly nome: string };
}

/** Quem aprova cada nível e quantas aprovações ele pede (padrão 1). */
export type Nivel = readonly [quem: readonly ('ana' | 'bia' | 'davi')[], minimo?: number];

const UM_NIVEL: readonly Nivel[] = [[['ana', 'bia', 'davi']]];

export async function novaPessoa(cena: Cena, opcoes: OpcoesDoMembro = {}): Promise<Aprovadora> {
  const membro = await criarMembro(cena.ref.empresa, {
    papel: 'aprovador',
    extras: ['titulos.editar'],
    ...opcoes,
  });
  return { ...membro, sessao: await entrar(cena.app, membro.email) };
}

/** Empresa com uma regra a partir de R$ 5.000,00 e os níveis dados (padrão: um, qualquer um dos três). */
export async function mesa(niveis: readonly Nivel[] = UM_NIVEL): Promise<Mesa> {
  return mesaNa(novaApp(), niveis);
}

/** A mesma mesa num app que já existe: várias empresas dividem um pool só. */
export async function mesaNa(app: Express, niveis: readonly Nivel[] = UM_NIVEL): Promise<Mesa> {
  const cena = await cenaDaAlcada(app);
  const pessoas = { ana: await novaPessoa(cena), bia: await novaPessoa(cena), davi: await novaPessoa(cena) };
  const doRetrato = niveis.map(([quem, minimo = 1], i): NivelDoRetrato => {
    const ids = quem.map((nome) => pessoas[nome].usuarioId);
    return porPessoas(i + 1, minimo, ids);
  });
  const nome = 'Alçada da diretoria';
  const { id } = await regraNa(cena, { nome, niveis: doRetrato });
  const caio = { usuarioId: cena.ref.usuarioId, sessao: cena.ref.sessao };
  return { ...cena, ...pessoas, caio, regra: { id, nome } };
}

export interface EmDecisao {
  readonly t: Titulo;
  /** Id da solicitação pendente. */
  readonly id: string;
}

const solicitacaoAtual = async (tituloId: string): Promise<string> =>
  (await ultimaSolicitacao(tituloId))?.id ?? '';

/** Título de Caio, aguardando aprovação, com a solicitação dele. */
export async function pendente(m: Mesa, valor = '9000.00'): Promise<EmDecisao> {
  const t = await lancarOk(m, valor);
  expect(t.status).toBe('aguardando_aprovacao');
  return { t, id: await solicitacaoAtual(t.id) };
}

export interface PedidoDeDecisao {
  readonly id: string;
  readonly por: Pessoa;
  readonly corpo: object;
  readonly chave?: string;
}

async function postar(cena: Cena, acao: 'aprovar' | 'rejeitar', p: PedidoDeDecisao): Promise<Response> {
  return request(cena.app)
    .post(`/api/v1/aprovacoes/${p.id}/${acao}`)
    .set('Cookie', `sid=${p.por.sessao.sid}`)
    .set('X-CSRF-Token', p.por.sessao.csrf)
    .set('Idempotency-Key', p.chave ?? novaChave('aprovacoes'))
    .send(p.corpo);
}

export const postarAprovar = async (cena: Cena, p: PedidoDeDecisao): Promise<Response> =>
  postar(cena, 'aprovar', p);
export const postarRejeitar = async (cena: Cena, p: PedidoDeDecisao): Promise<Response> =>
  postar(cena, 'rejeitar', p);

export type Decidir = (cena: Cena, id: string, por: Pessoa) => Promise<Response>;

/** Aprova ou rejeita, na versão 1 da solicitação. */
export const aprovar: Decidir = async (cena, id, por) =>
  postarAprovar(cena, { id, por, corpo: { versao: 1 } });
export const rejeitar: Decidir = async (cena, id, por) =>
  postarRejeitar(cena, { id, por, corpo: { versao: 1, justificativa: MOTIVO } });

/** Aprova na versão dada. */
export async function aprovarNa(
  cena: Cena,
  versao: number,
  p: Omit<PedidoDeDecisao, 'corpo'>,
): Promise<Response> {
  return postarAprovar(cena, { ...p, corpo: { versao } });
}

/** Exige o 200 e a resposta no contrato. */
export async function ok(pedido: Promise<Response>): Promise<Solicitacao> {
  const resposta = await pedido;
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return Resposta.parse(resposta.body).dados;
}

/** Título, parcelas, solicitações, decisões e a auditoria de todos, como gravados. */
export async function retratoDo(tituloId: string): Promise<unknown> {
  const { rows } = await dono.query<{ retrato: unknown }>(
    `select jsonb_build_object(
       'solicitacoes', (select jsonb_agg(to_jsonb(s) order by s.numero) from solicitacoes_aprovacao s
                         where s.titulo_id = $1),
       'decisoes', (select jsonb_agg(to_jsonb(d) order by d.id) from aprovacao_decisoes d
                     join solicitacoes_aprovacao s on s.id = d.solicitacao_id where s.titulo_id = $1),
       'auditorias', (select count(*) from auditoria_logs a join solicitacoes_aprovacao s on s.id = a.entidade_id
                       where s.titulo_id = $1)) as retrato`,
    [tituloId],
  );
  return [await gravadoDo(tituloId), rows[0]?.retrato];
}

/** Pedido recusado: devolve o erro e prova que nada do título mudou. */
export async function recusada(t: Titulo, pedir: () => Promise<Response>): Promise<Recusa> {
  const antes = await retratoDo(t.id);
  const resposta = await pedir();
  expect(resposta.status, JSON.stringify(resposta.body)).toBeGreaterThanOrEqual(400);
  expect(await retratoDo(t.id)).toEqual(antes);
  return recusaDe(resposta);
}

/** Aprovar e rejeitar, as duas recusadas sem efeito: "status código" de cada uma. */
export async function nenhumaDas(m: Mesa, { t, id }: EmDecisao, por: Pessoa): Promise<string[]> {
  const codigos: string[] = [];
  for (const decidir of [aprovar, rejeitar]) {
    const { status, codigo } = await recusada(t, async () => decidir(m, id, por));
    codigos.push(`${String(status)} ${codigo}`);
  }
  return codigos;
}

/** A mesma recusa nas duas rotas, para comparar com `nenhumaDas`. */
export const nasDuas = (recusa: string): string[] => [recusa, recusa];

export interface DecisaoGravada {
  readonly nivel: number;
  readonly por: string;
  readonly decisao: string;
  readonly justificativa: string | null;
}

/** Decisões da solicitação, na ordem gravada. */
export async function decisoesDa(id: string): Promise<DecisaoGravada[]> {
  const { rows } = await dono.query<DecisaoGravada>(
    `select nivel, usuario_id as por, decisao, justificativa from aprovacao_decisoes
      where solicitacao_id = $1 order by created_at, id`,
    [id],
  );
  return rows;
}

export const tituloAgora = async (cena: Cena, id: string): Promise<Titulo> => tituloDe(await ler(cena, id));

/** Edição sensível (vencimento) por `por`, na versão de `t`. */
export async function mudarVencimento(
  m: Mesa,
  { t, por }: { readonly t: Titulo; readonly por: Pessoa },
  data = '2027-04-20',
): Promise<Response> {
  const corpo = { versao: t.versao, justificativa: 'Fornecedor adiou a cobrança', ...comVencimento(t, data) };
  return editar(m.app, por.sessao, { id: t.id, corpo });
}

/** O título editado por `por`, com a solicitação nova que a edição abriu. */
export async function editado(m: Mesa, t: Titulo, por: Pessoa): Promise<EmDecisao> {
  const resposta = await mudarVencimento(m, { t, por }, `2027-04-${String(10 + t.versao)}`);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  const depois = tituloDe(resposta);
  expect(depois.status).toBe('aguardando_aprovacao');
  return { t: depois, id: await solicitacaoAtual(t.id) };
}
