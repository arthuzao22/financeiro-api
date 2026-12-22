import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { auditoriasCompletas, fotografar } from '../../titulos/__tests__/apoio-de-edicao-com-alcada.js';
import { type Cena, recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import { TituloSchema } from '../../titulos/openapi/titulos.respostas.js';
import type { Titulo } from '../../titulos/__tests__/cenario-de-titulos.js';
import { SolicitacaoDeAprovacaoSchema } from '../openapi/central-de-aprovacoes.respostas.js';
import { alterar } from './apoio-de-regras.js';
import {
  type EmDecisao,
  type Mesa,
  novaPessoa,
  pendente,
  type Pessoa,
  retratoDo,
  type Solicitacao,
} from './apoio-de-decisoes.js';

/**
 * Apoio de aprovar em lote e de reaplicar a regra (S5.5d; RN-08, RN-09, RN-18, D65 a, b, c), sobre a mesa
 * da S5.5b. Toda recusa prova que nada mudou em nenhum dos títulos.
 */

export interface Envio {
  readonly por: Pessoa;
  readonly corpo: object;
  readonly chave?: string;
}

export async function enviar(cena: Cena, caminho: string, e: Envio): Promise<Response> {
  return request(cena.app)
    .post(`/api/v1${caminho}`)
    .set('Cookie', `sid=${e.por.sessao.sid}`)
    .set('X-CSRF-Token', e.por.sessao.csrf)
    .set('Idempotency-Key', e.chave ?? novaChave('s55d'))
    .send(e.corpo);
}

/** Item do corpo: a solicitação e a versão que a pessoa leu. */
export type Item = readonly [de: Pick<EmDecisao, 'id'>, versao?: number];

export const corpoDoLote = (itens: readonly Item[]): object => ({
  itens: itens.map(([{ id }, versao = 1]) => ({ id, versao })),
});

export async function lote(cena: Cena, por: Pessoa, ...itens: readonly Item[]): Promise<Response> {
  return enviar(cena, '/aprovacoes/lote', { por, corpo: corpoDoLote(itens) });
}

const RespostaDoLote = z.object({ dados: z.array(SolicitacaoDeAprovacaoSchema.strict()) }).strict();

/** Exige o 200, o contrato e as solicitações na ordem pedida. */
export async function loteOk(cena: Cena, por: Pessoa, ...itens: readonly Item[]): Promise<Solicitacao[]> {
  return lidas(await lote(cena, por, ...itens), itens);
}

export function lidas(resposta: Response, itens: readonly Item[]): Solicitacao[] {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  const { dados } = RespostaDoLote.parse(resposta.body);
  expect(dados.map((s) => s.id)).toEqual(itens.map(([{ id }]) => id));
  return dados;
}

/** 422 `lote_recusado`: os itens recusados. */
export function recusadosDe(resposta: Response): unknown {
  const { status, codigo, detalhes } = recusaDe(resposta);
  expect([status, codigo], JSON.stringify(resposta.body)).toEqual([422, 'lote_recusado']);
  expect(Object.keys(detalhes)).toEqual(['recusados']);
  return detalhes.recusados;
}

/** O pedido não muda nada em nenhum dos títulos. */
export async function semMudar(
  titulos: readonly Pick<EmDecisao, 't'>[],
  acao: () => Promise<Response>,
): Promise<Response> {
  const fotos = async (): Promise<unknown[]> => {
    const lidos: unknown[] = [];
    for (const { t } of titulos) lidos.push(await retratoDo(t.id), await auditoriasCompletas(t.id));
    return lidos;
  };
  const antes = await fotos();
  const resposta = await acao();
  expect(await fotos()).toEqual(antes);
  return resposta;
}

const POR_APP = 25;

/** Vários títulos de `desde` reais e centavos crescentes; app nova a cada 25, pelo limite de escritas por minuto. */
export async function variosPendentes(m: Mesa, quantos: number, desde = 9000): Promise<EmDecisao[]> {
  const todos: EmDecisao[] = [];
  let mesa = m;
  for (let i = 0; i < quantos; i += 1) {
    if (i % POR_APP === 0) mesa = { ...m, app: novaApp() };
    todos.push(await pendente(mesa, (desde + i / 100).toFixed(2)));
  }
  return todos;
}

export async function reaplicar(
  cena: Cena,
  { t, id }: { readonly t: Pick<Titulo, 'id'>; readonly id: string },
  { por, versao = 1, chave = novaChave('s55d') }: { por: Pessoa; versao?: number; chave?: string },
): Promise<Response> {
  const corpo = { solicitacaoId: id, versao };
  return enviar(cena, `/titulos/${t.id}/reaplicar-aprovacao`, { por, corpo, chave });
}

const RespostaDoTitulo = z.object({ dados: TituloSchema.strict() }).strict();

export function tituloDoReaplicar(resposta: Response): Titulo {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return RespostaDoTitulo.parse(resposta.body).dados;
}

/** Administradora que não criou nem editou nada. */
export const novaEva = async (m: Mesa): Promise<Awaited<ReturnType<typeof novaPessoa>>> =>
  novaPessoa(m, { papel: 'admin_empresa', extras: [] });

/** PATCH da regra da mesa, por Caio, na versão dada. */
export async function mudarRegra(m: Mesa, mudancas: object, versao = 1): Promise<Response> {
  const daRegra = { app: m.app, empresa: m.ref.empresa, usuarioId: m.ref.usuarioId, sessao: m.caio.sessao };
  return alterar(daRegra, { id: m.regra.id, corpo: { versao, ...mudancas } });
}

/** Título e cada solicitação: "status", "status nível decisões". */
export async function resumoDo(tituloId: string): Promise<string[]> {
  const { status, solicitacoes } = await fotografar(tituloId);
  return [status, ...solicitacoes.map((s) => `${s.status} ${String(s.nivel)} ${String(s.decisoes)}`)];
}
