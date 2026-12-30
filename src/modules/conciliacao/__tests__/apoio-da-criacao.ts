// Apoio de POST /extratos/:linhaId/criar-movimentacao (S7.7b), sobre a cena da conciliação.
import type { Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { inserirRegra, porPapel } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { assinar } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { JUSTIFICATIVA } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { AvulsaSchema } from '../../avulsas/openapi/avulsas.respostas.js';
import { postarEm } from '../../baixas/__tests__/apoio-do-teto.js';
import type { RecusaDaBaixa } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { ConciliacaoSchema } from '../openapi/conciliacao.respostas.js';
import { type Opcoes, recusadoSemGravar } from './apoio-da-conciliacao.js';
import type { Cena } from './apoio-das-sugestoes.js';

const CriadaSchema = z.object({ movimentacao: AvulsaSchema, conciliacao: ConciliacaoSchema }).strict();
export type Criada = z.infer<typeof CriadaSchema>;

/** Tarifa, sem o que vier em `corpo`. */
export async function criarPelaLinha(
  cena: Cena,
  linhaId: string,
  { corpo = {}, sessao = cena.sessao, chave = novaChave('pela-linha') }: Opcoes & { corpo?: object } = {},
): Promise<Response> {
  const { categoriaId } = cena;
  const caminho = `/extratos/${linhaId}/criar-movimentacao`;
  const base = { tipo: 'tarifa', descricao: 'Cesta de serviços', categoriaId };
  return postarEm(cena, sessao, { caminho, corpo: { ...base, ...corpo }, chave });
}

export const ajustePelaLinha = ({ patrimonialId }: Cena, corpo: object = {}): object => ({
  tipo: 'ajuste_saldo',
  categoriaId: patrimonialId,
  justificativa: JUSTIFICATIVA,
  ...corpo,
});

export function criadaDe(resposta: Response): Criada {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  return z.object({ dados: CriadaSchema }).strict().parse(resposta.body).dados;
}

export const criarOk = async (cena: Cena, linhaId: string, corpo: object = {}): Promise<Criada> =>
  criadaDe(await criarPelaLinha(cena, linhaId, { corpo }));

/** O erro, com a prova de que nada mudou na empresa. */
export const criacaoRecusada = async (
  cena: Cena,
  linhaId: string,
  corpo: object = {},
): Promise<RecusaDaBaixa> => recusadoSemGravar(cena, async () => criarPelaLinha(cena, linhaId, { corpo }));

/** Liga o módulo de aprovações, com uma regra ativa a partir deste valor (`null`: qualquer um). */
export async function comRegra(cena: Cena, valorMinimo: string | null): Promise<void> {
  // A empresa só pode ter uma assinatura vigente: a nova dá os dois módulos.
  await dono.query('delete from assinaturas_plataforma where id = $1', [cena.assinaturaId]);
  await assinar({ organizacaoId: cena.empresa }, { modulos: ['bancario', 'aprovacoes'] });
  const niveis = [porPapel(1, 1, 'aprovador')];
  await inserirRegra({ organizacaoId: cena.empresa, valorMinimo, niveis });
}

export interface NoLivro {
  readonly id: string;
  readonly tipo: string;
  readonly sentido: string;
  readonly valor: string;
  readonly data: string;
  readonly origem: string;
}

export async function livroNa(empresa: string): Promise<NoLivro[]> {
  const { rows } = await dono.query<NoLivro>(
    `select id, tipo, sentido, valor::text as valor, data_efetiva::text as data, origem from movimentacoes
      where organizacao_id = $1 order by created_at, id`,
    [empresa],
  );
  return rows;
}
