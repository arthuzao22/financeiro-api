// Apoio de GET /conciliacao/pendentes e /pendentes/livro (S7.9c) e da situação no livro. Dinheiro em centavos.
import type { Express } from 'express';
import { expect } from 'vitest';
import { z } from 'zod';
import { SITUACOES_NA_CONCILIACAO } from '../../../domain/conciliacao/situacao-da-movimentacao.js';
import { inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { ler, type Linha, linhasDe } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import { PendentesNoLivroSchema, PendentesSchema } from '../openapi/pendentes.respostas.js';
import { avulsa, conciliarOk } from './apoio-da-conciliacao.js';
import { type Cena, noExtrato, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';

async function dadosDe<T>(cena: Cena, caminho: string, schema: z.ZodType<T>): Promise<T> {
  const resposta = await ler(cena, { caminho });
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return z.object({ dados: schema }).strict().parse(resposta.body).dados;
}

export const pendentesDe = async (cena: Cena): Promise<z.infer<typeof PendentesSchema>> =>
  dadosDe(cena, '/conciliacao/pendentes', PendentesSchema);

export const pendentesNoLivroDe = async (cena: Cena): Promise<z.infer<typeof PendentesNoLivroSchema>> =>
  dadosDe(cena, '/conciliacao/pendentes/livro', PendentesNoLivroSchema);

export async function umaLinha(cena: Cena, centavos: bigint, dia: number): Promise<string> {
  const [id = ''] = await noExtrato(cena, [{ centavos, dia }]);
  return id;
}

/** A base do parecer: R$ 10.000,00 na conta, +10000 em 01/12 e -5000 em 20/12, as duas conciliadas. */
export async function novaBase(app: Express): Promise<Cena> {
  const cena = await novaCenaDeConciliacao(app);
  const { organizacaoId } = cena;
  const banco = { tipo: 'banco', bancoCodigo: '756', agencia: '1', conta: '33', saldoInicial: '10000.00' };
  const base = { ...cena, contaId: await inserirConta({ organizacaoId, ...banco }) };
  for (const [centavos, dia] of [
    [10_000n, 1],
    [-5_000n, 20],
  ] as const) {
    const linhas = [await umaLinha(base, centavos, dia)];
    await conciliarOk(base, { linhas, movs: [await avulsa(base, centavos, dia)] });
  }
  return base;
}

export const situacaoNoLivro = async (cena: Cena, id: string): Promise<string | undefined> =>
  (await linhasDe(cena, { limite: 200 })).find((linha) => linha.id === id)?.situacaoConciliacao;

/** O filtro de cada situação traz exatamente as linhas que mostram essa situação. */
async function conferirFiltros(cena: Cena): Promise<readonly Linha[]> {
  const todas = await linhasDe(cena, { limite: 200 });
  for (const situacaoConciliacao of SITUACOES_NA_CONCILIACAO) {
    const esperadas = todas.filter((linha) => linha.situacaoConciliacao === situacaoConciliacao);
    expect(await linhasDe(cena, { limite: 200, situacaoConciliacao })).toEqual(esperadas);
  }
  return todas;
}

/** `L` linhas, `M` movimentações e `N` nascidas do extrato pendentes, com os contadores iguais ao filtro. */
export async function lmn(cena: Cena): Promise<string> {
  const { linhasPendentes } = await pendentesDe(cena);
  const { movimentacoesPendentes, nascidasDoExtrato } = await pendentesNoLivroDe(cena);
  const pendentes = (await conferirFiltros(cena)).filter((l) => l.situacaoConciliacao === 'pendente');
  expect(pendentes).toHaveLength(movimentacoesPendentes);
  expect(pendentes.filter(({ origem }) => origem === 'conciliacao')).toHaveLength(nascidasDoExtrato);
  return `L${String(linhasPendentes)} M${String(movimentacoesPendentes)} N${String(nascidasDoExtrato)}`;
}
