// Apoio do CSV (S7.5): os modelos pela rota e o arquivo no formato do modelo genérico. Tudo fictício, em centavos.
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import { MODELO_GENERICO } from '../../../domain/extratos/csv/modelo-generico.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { MapeamentoCsvSchema } from '../openapi/mapeamentos-csv.respostas.js';
import { type Cena, criarOk, enviar, type Opcoes, processar } from './apoio-das-importacoes.js';

export const GENERICO: MapeamentoCsv = MODELO_GENERICO.config;
export type Modelo = z.infer<typeof MapeamentoCsvSchema>;

const ROTA = '/api/v1/mapeamentos-csv';

export async function lerModelos(cena: Cena, caminho = '', opcoes: Opcoes = {}): Promise<Response> {
  const { sessao = cena.sessao } = opcoes;
  return request(cena.app).get(`${ROTA}${caminho}`).set('Cookie', `sid=${sessao.sid}`);
}

async function escrever(cena: Cena, pedido: request.Test, { sessao, chave }: Opcoes): Promise<Response> {
  const { sid, csrf } = sessao ?? cena.sessao;
  return pedido
    .set('Cookie', `sid=${sid}`)
    .set('X-CSRF-Token', csrf)
    .set('Idempotency-Key', chave ?? novaChave('mapeamento'));
}

export const criarModelo = async (cena: Cena, corpo: object = {}, opcoes: Opcoes = {}): Promise<Response> =>
  escrever(
    cena,
    request(cena.app)
      .post(ROTA)
      .send({ contaId: null, nome: 'Banco fictício', config: GENERICO, ...corpo }),
    opcoes,
  );

export const alterarModelo = async (
  cena: Cena,
  { id, ...corpo }: { readonly id: string; readonly [campo: string]: unknown },
  opcoes: Opcoes = {},
): Promise<Response> => escrever(cena, request(cena.app).patch(`${ROTA}/${id}`).send(corpo), opcoes);

export function modeloDe(resposta: Response, status = 200): Modelo {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(status);
  return z.object({ dados: MapeamentoCsvSchema }).strict().parse(resposta.body).dados;
}

export const criarModeloOk = async (cena: Cena, corpo: object = {}): Promise<Modelo> =>
  modeloDe(await criarModelo(cena, corpo), 201);

export const alterarModeloOk = async (
  cena: Cena,
  corpo: { readonly id: string; readonly [campo: string]: unknown },
): Promise<Modelo> => modeloDe(await alterarModelo(cena, corpo));

export interface LinhaCsv {
  readonly valor: bigint;
  readonly data?: string;
  readonly texto?: string;
}

/** No formato do modelo genérico. */
export const csv = (linhas: readonly LinhaCsv[]): string =>
  [
    'Data;Histórico;Valor',
    ...linhas.map(({ valor, data = '10/12/2026', texto = 'CAFE' }) =>
      [data, texto, Dinheiro.deCentavos(valor).paraDecimal().replace('.', ',')].join(';'),
    ),
  ].join('\n');

export const enviarCsv = async (cena: Cena, texto: string | Uint8Array): Promise<string> =>
  enviar(cena, texto, { mime: 'text/csv' });

/** Envia, cria com o modelo e processa; devolve o id. */
export async function importarCsv(
  cena: Cena,
  texto: string | Uint8Array,
  mapeamentoId: string,
): Promise<string> {
  const { id } = await criarOk(cena, { arquivoId: await enviarCsv(cena, texto), mapeamentoId });
  await processar(cena, id);
  return id;
}
