// Apoio de POST /conciliacao/sugestoes/aceitar (S7.7c), sobre a cena das sugestões.
import type { Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import type { ParSugerido } from '../../../domain/conciliacao/pares-da-sugestao.js';
import { movimentacaoDe } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { postarEm } from '../../baixas/__tests__/apoio-do-teto.js';
import type { RecusaDaBaixa } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { ConciliacaoSchema } from '../openapi/conciliacao.respostas.js';
import { avulsa, type Conciliada, linhas, type Opcoes, recusadoSemGravar } from './apoio-da-conciliacao.js';
import { type Cena, decimal, type Item } from './apoio-das-sugestoes.js';

/** O corpo como veio, com a conta da cena se não disser outra. */
export async function pedirAceite(cena: Cena, corpo: object, opcoes: Opcoes = {}): Promise<Response> {
  const { sessao = cena.sessao, chave = novaChave('aceite') } = opcoes;
  const caminho = '/conciliacao/sugestoes/aceitar';
  return postarEm(cena, sessao, { caminho, corpo: { contaId: cena.contaId, ...corpo }, chave });
}

export const aceitar = async (
  cena: Cena,
  pares: readonly ParSugerido[],
  opcoes: Opcoes = {},
): Promise<Response> => pedirAceite(cena, { pares }, opcoes);

/** O corpo do 201, sem campo a mais. */
export function aceitasDe(resposta: Response): Conciliada[] {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  return z.object({ dados: ConciliacaoSchema.array() }).strict().parse(resposta.body).dados;
}

export const aceiteRecusado = async (
  cena: Cena,
  pares: readonly ParSugerido[],
  opcoes: Opcoes = {},
): Promise<RecusaDaBaixa> => recusadoSemGravar(cena, async () => aceitar(cena, pares, opcoes));

/** Uma linha e uma avulsa de mesmo dia para cada valor. Valores diferentes entre si: todos são `alta`. */
export async function novosPares(cena: Cena, ...centavos: readonly bigint[]): Promise<ParSugerido[]> {
  const doExtrato = await linhas(cena, ...centavos);
  const pares: ParSugerido[] = [];
  for (const [i, valor] of centavos.entries()) {
    pares.push({ linhaId: doExtrato[i] ?? '', movimentacaoId: await avulsa(cena, valor) });
  }
  return pares;
}

/** Como `novosPares`, com o livro gravado por SQL: não gasta o limite de escritas da rota. */
export async function paresDiretos(cena: Cena, ...centavos: readonly bigint[]): Promise<ParSugerido[]> {
  const doExtrato = await linhas(cena, ...centavos);
  const pares: ParSugerido[] = [];
  for (const [i, valor] of centavos.entries()) {
    pares.push({ linhaId: doExtrato[i] ?? '', movimentacaoId: await movimentacaoDe(cena, decimal(valor)) });
  }
  return pares;
}

/** O que a pessoa marcaria: em cada linha, a sugestão de confiança alta. */
export const altasDe = (itens: readonly Item[]): ParSugerido[] =>
  itens.flatMap(({ linha, sugestoes }) =>
    sugestoes
      .filter(({ confianca }) => confianca === 'alta')
      .map(({ id }) => ({ linhaId: linha.id, movimentacaoId: id })),
  );
