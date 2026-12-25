// Apoio da prévia da baixa pela rota (S6.5b).
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import type { SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { PreviaDaBaixaSchema } from '../openapi/previa-da-baixa.respostas.js';
import { pagar, type CenaDePagamento, ROTA, type TituloDaCena } from './cenario-da-rota-de-baixas.js';

export type Previa = z.infer<typeof PreviaDaBaixaSchema>;

const Corpo = z.object({ dados: PreviaDaBaixaSchema.strict() }).strict();

/** Sem o que vier em `consulta`: a 1ª parcela, hoje e o saldo. */
export async function prever(
  cena: CenaDePagamento,
  alvo: { readonly titulo: TituloDaCena; readonly consulta?: object },
  sessao: SessaoWeb = cena.sessao,
): Promise<Response> {
  const { titulo, consulta = {} } = alvo;
  return request(cena.app)
    .get(`${ROTA}/${titulo.tituloId}/baixas/previa`)
    .set('Cookie', `sid=${sessao.sid}`)
    .query({ parcelaId: titulo.parcelas[0], ...consulta });
}

export async function preverOk(
  cena: CenaDePagamento,
  titulo: TituloDaCena,
  consulta: object = {},
): Promise<Previa> {
  const resposta = await prever(cena, { titulo, consulta });
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return Corpo.parse(resposta.body).dados;
}

/** A baixa como o painel deve mandar: os campos da prévia como vieram. */
export async function baixarComo(
  cena: CenaDePagamento,
  titulo: TituloDaCena,
  { versao, parcelaId, dataEfetiva, valorPago, multa, juros, desconto }: Previa,
): Promise<Response> {
  const corpo = { versao, parcelaId, dataEfetiva, valorPago, multa, juros, desconto };
  return pagar(cena, { titulo, corpo });
}
