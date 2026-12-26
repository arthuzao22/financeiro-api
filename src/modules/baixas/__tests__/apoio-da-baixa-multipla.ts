// Apoio de POST /baixas pela rota (S6.6c). Pagamentos em centavos, como em `apoio-do-nucleo`.
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { somarValores } from '../../../domain/valores/somar-valores.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { TituloSchema } from '../../titulos/openapi/titulos.respostas.js';
import { BaixaMultiplaSchema } from '../openapi/baixa-multipla.respostas.js';
import { semGravar } from './apoio-do-comprovante.js';
import { type Pagamento, titulosDoPedido } from './apoio-do-nucleo.js';
import { postarEm } from './apoio-do-teto.js';
import {
  type CenaDePagamento,
  type OpcoesDoPedido,
  type RecusaDaBaixa,
  ROTA,
} from './cenario-da-rota-de-baixas.js';

const Registrada = z.object({ dados: BaixaMultiplaSchema }).strict();
export type Multipla = z.infer<typeof BaixaMultiplaSchema>;

/** Na conta da cena, em 09/12/2026, com o total certo; `mudancas` troca ou acrescenta campos. */
export function corpoDaMultipla(
  { contaId }: CenaDePagamento,
  pagamentos: readonly Pagamento[],
  mudancas: object = {},
): object {
  const titulos = titulosDoPedido(pagamentos);
  const pagos = titulos.flatMap(({ parcelas }) => parcelas.map(({ valorPago }) => valorPago));
  return {
    contaId,
    dataEfetiva: '2026-12-09',
    valorTotal: somarValores(pagos).paraDecimal(),
    titulos: titulos.map(({ parcelas, ...titulo }) => ({
      ...titulo,
      parcelas: parcelas.map(({ parcelaId, valorPago, multa, juros, desconto }) => ({
        parcelaId,
        valorPago: valorPago.paraDecimal(),
        multa: multa.paraDecimal(),
        juros: juros.paraDecimal(),
        desconto: desconto.paraDecimal(),
      })),
    })),
    ...mudancas,
  };
}

/** Sem sessão ou chave, a de quem paga na cena e uma nova. */
export async function baixarVarias(
  cena: CenaDePagamento,
  corpo: object,
  { sessao = cena.sessao, chave = novaChave('multipla') }: OpcoesDoPedido = {},
): Promise<Response> {
  return postarEm(cena, sessao, { caminho: '/baixas', corpo, chave });
}

/** O corpo do 201, sem campo a mais. */
export function multiplaDe(resposta: Response): Multipla {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  return Registrada.parse(resposta.body).dados;
}

export const baixarOk = async (
  cena: CenaDePagamento,
  pagamentos: readonly Pagamento[],
  mudancas: object = {},
): Promise<Multipla> => multiplaDe(await baixarVarias(cena, corpoDaMultipla(cena, pagamentos, mudancas)));

/** O erro, com a prova de que nada mudou na empresa. */
export const multiplaRecusada = async (
  cena: CenaDePagamento,
  corpo: object,
  opcoes: OpcoesDoPedido = {},
): Promise<RecusaDaBaixa> => semGravar(cena, async () => baixarVarias(cena, corpo, opcoes));

/** O 422 com as recusas dos itens. */
export const loteRecusado = (...recusados: readonly object[]): RecusaDaBaixa => ({
  status: 422,
  codigo: 'lote_recusado',
  detalhes: { recusados },
});

/** O `depois` de cada auditoria da baixa, na ordem em que foram gravadas. */
export async function auditadasEm(movimentacaoId: string): Promise<Record<string, unknown>[]> {
  const { rows } = await dono.query<{ depois: Record<string, unknown> }>(
    `select depois from auditoria_logs where entidade_id = $1 and entidade_tipo = 'baixa' order by id`,
    [movimentacaoId],
  );
  return rows.map(({ depois }) => depois);
}

/** O título como o painel o lê depois da baixa. */
export async function tituloLido(
  { app, sessao }: CenaDePagamento,
  tituloId: string,
): Promise<z.infer<typeof TituloSchema>> {
  const resposta = await request(app).get(`${ROTA}/${tituloId}`).set('Cookie', `sid=${sessao.sid}`);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return z.object({ dados: TituloSchema.strict() }).parse(resposta.body).dados;
}
