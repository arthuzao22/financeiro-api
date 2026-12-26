// Apoio das consultas do livro pela rota (S6.9; D85). A conta C é `contaId`, com 100000 centavos, e a D é
// `outraContaId`, com -5000; as duas com corte em 01/12/2026.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { erroDe, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { type Cena, lancarOk, novaCena, transferirOk } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { estornarOk } from '../../baixas/__tests__/apoio-do-estorno.js';
import { novoTitulo, pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { ExtratoSchema, MovimentacaoSchema, SaldosSchema } from '../openapi/movimentacoes.respostas.js';

export type Linha = z.infer<typeof MovimentacaoSchema>;
export type Extrato = z.infer<typeof ExtratoSchema>;
export type Saldos = z.infer<typeof SaldosSchema>;

const Pagina = z
  .object({
    dados: z.array(MovimentacaoSchema),
    meta: z.object({ proximoCursor: z.string().nullable() }).strict(),
  })
  .strict();

export interface Leitura {
  readonly caminho: string;
  readonly consulta?: object;
  /** Padrão: a de quem lança na cena. */
  readonly sessao?: SessaoWeb;
}

export async function ler(
  cena: Pick<Cena, 'app' | 'sessao'>,
  { caminho, consulta = {}, sessao = cena.sessao }: Leitura,
): Promise<Response> {
  return request(cena.app).get(`/api/v1${caminho}`).query(consulta).set('Cookie', `sid=${sessao.sid}`);
}

function corpoOk<T>(resposta: Response, schema: z.ZodType<T>): T {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return schema.parse(resposta.body);
}

/** `status codigo` da recusa. */
export const recusaDa = (resposta: Response): string =>
  `${String(resposta.status)} ${erroDe(resposta).codigo}`;

export async function paginaDe(
  cena: Cena,
  consulta: object = {},
  sessao: SessaoWeb = cena.sessao,
): Promise<z.infer<typeof Pagina>> {
  return corpoOk(await ler(cena, { caminho: '/movimentacoes', consulta, sessao }), Pagina);
}

export const linhasDe = async (cena: Cena, consulta: object = {}, sessao?: SessaoWeb): Promise<Linha[]> =>
  (await paginaDe(cena, consulta, sessao)).dados;

export async function linhaDe(cena: Cena, id: string, sessao?: SessaoWeb): Promise<Linha> {
  const linha = (await linhasDe(cena, {}, sessao)).find((uma) => uma.id === id);
  if (linha === undefined) throw new Error(`linha ${id} fora da lista`);
  return linha;
}

/** Padrão: a conta C. */
export async function extratoDe(
  cena: Cena,
  [inicio, fim]: readonly [string, string],
  contaId = cena.contaId,
): Promise<Extrato> {
  const resposta = await ler(cena, { caminho: `/contas/${contaId}/extrato`, consulta: { inicio, fim } });
  return corpoOk(resposta, z.object({ dados: ExtratoSchema }).strict()).dados;
}

export const saldosDe = async (cena: Cena): Promise<Saldos> =>
  corpoOk(await ler(cena, { caminho: '/contas/saldos' }), z.object({ dados: SaldosSchema }).strict()).dados;

/** Só enquanto a conta não tem uso; o `saldo_atual` anda pelo gatilho. */
async function prepararConta(id: string, nome: string, saldo: string): Promise<void> {
  await dono.query(
    `update contas_financeiras set nome = $2, saldo_inicial = $3, data_saldo_inicial = '2026-12-01'
      where id = $1`,
    [id, nome, saldo],
  );
}

/** A empresa só com C e D, sem movimento. */
export async function contasDoParecer(app: Express): Promise<Cena> {
  const cena = await novaCena(app);
  await prepararConta(cena.contaId, 'Conta C', '1000.00');
  await prepararConta(cena.outraContaId, 'Conta D', '-50.00');
  return cena;
}

export interface Lancadas {
  readonly recebimento: string;
  readonly tarifa: string;
  readonly pagamento: string;
  readonly estorno: string;
  readonly saida: string;
  readonly entrada: string;
}

/** O livro do parecer, tudo pela rota. */
export async function livroDoParecer(cena: Cena): Promise<Lancadas> {
  const parcelas = [{ valor: '500.00', vencimento: '2026-12-03' }];
  const vendido = await novoTitulo(cena, { tipo: 'receber', total: '500.00', parcelas, aprovado: false });
  const recebido = await pagarOk(cena, vendido, { valorPago: '500.00', dataEfetiva: '2026-12-03' });
  const tarifa = await lancarOk(cena, { valor: '12.90', dataEfetiva: '2026-12-03' });
  const corpo = { valorPago: '1020.00', multa: '20.00', dataEfetiva: '2026-12-10' };
  const pago = await pagarOk(cena, await novoTitulo(cena), corpo);
  const { estorno } = await estornarOk(cena, pago.baixa.id, { dataEfetiva: '2026-12-15' });
  const { saida, entrada } = await transferirOk(cena, { valor: '300.00', dataEfetiva: '2026-12-20' });
  return {
    recebimento: recebido.baixa.id,
    tarifa: tarifa.id,
    pagamento: pago.baixa.id,
    estorno: estorno.id,
    saida: saida.id,
    entrada: entrada.id,
  };
}
