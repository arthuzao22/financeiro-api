// Apoio de POST /conciliacao (S7.7a), sobre a cena das sugestões. Dinheiro em centavos, com sinal.
import type { Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { desfazendoConciliacao } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { naSessao } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import type { SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { erroDe } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { lancarOk } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { postarEm } from '../../baixas/__tests__/apoio-do-teto.js';
import { gravadoNa, type RecusaDaBaixa } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { agir } from '../../extratos/__tests__/apoio-das-importacoes.js';
import { ConciliacaoSchema } from '../openapi/conciliacao.respostas.js';
import { type Cena, decimal, emDezembro, noExtrato } from './apoio-das-sugestoes.js';

export interface Lados {
  readonly linhas: readonly string[];
  readonly movs: readonly string[];
  /** Sem ela, a da cena. */
  readonly contaId?: string;
}

export interface Opcoes {
  readonly sessao?: SessaoWeb;
  readonly chave?: string;
}

/** O corpo como veio. */
export async function pedirConciliacao(cena: Cena, corpo: object, opcoes: Opcoes = {}): Promise<Response> {
  const { sessao = cena.sessao, chave = novaChave('conciliacao') } = opcoes;
  return postarEm(cena, sessao, { caminho: '/conciliacao', corpo, chave });
}

export const conciliar = async (cena: Cena, lados: Lados, opcoes: Opcoes = {}): Promise<Response> => {
  const { linhas: linhaIds, movs: movimentacaoIds, contaId = cena.contaId } = lados;
  return pedirConciliacao(cena, { contaId, linhaIds, movimentacaoIds }, opcoes);
};

export type Conciliada = z.infer<typeof ConciliacaoSchema>;

/** O corpo do 201, sem campo a mais. */
export function conciliadaDe(resposta: Response): Conciliada {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  return z.object({ dados: ConciliacaoSchema }).strict().parse(resposta.body).dados;
}

export const conciliarOk = async (cena: Cena, lados: Lados): Promise<Conciliada> =>
  conciliadaDe(await conciliar(cena, lados));

/** Tudo que conciliar, estornar e desfazer importação podem mudar na empresa. */
export async function retratoDa(
  cena: Cena,
): Promise<{ readonly empresa: Record<string, unknown>; readonly conciliacao: unknown }> {
  const { rows } = await dono.query(
    `select (select jsonb_agg(to_jsonb(c) order by c.id) from conciliacoes c
              where c.organizacao_id = $1) as conciliacoes,
            (select jsonb_agg(to_jsonb(i) order by i.id) from conciliacao_itens i
              where i.organizacao_id = $1) as itens,
            (select count(*) from extrato_linhas where organizacao_id = $1 and anulada_em is not null) as anuladas,
            (select jsonb_agg(to_jsonb(i) order by i.id) from importacoes_extrato i
              where i.organizacao_id = $1) as importacoes`,
    [cena.empresa],
  );
  return { empresa: z.record(z.string(), z.unknown()).parse(await gravadoNa(cena)), conciliacao: rows[0] };
}

/** O erro, com a prova de que nada mudou na empresa, nem na auditoria. */
export async function recusadoSemGravar(cena: Cena, acao: () => Promise<Response>): Promise<RecusaDaBaixa> {
  const antes = await retratoDa(cena);
  const resposta = await acao();
  expect(resposta.status, JSON.stringify(resposta.body)).toBeGreaterThanOrEqual(400);
  expect(await retratoDa(cena)).toEqual(antes);
  const { codigo, detalhes } = erroDe(resposta);
  return { status: resposta.status, codigo, detalhes };
}

export const recusada = async (cena: Cena, lados: Lados, opcoes: Opcoes = {}): Promise<RecusaDaBaixa> =>
  recusadoSemGravar(cena, async () => conciliar(cena, lados, opcoes));

/** `201`, ou `422 codigo`. */
export const resumo = (resposta: Response): string =>
  resposta.status < 400 ? String(resposta.status) : `${String(resposta.status)} ${erroDe(resposta).codigo}`;

export const JUSTIFICATIVA_DE_DESFAZER = 'Linha do outro pagamento';

/** POST /conciliacao/:id/desfazer (S7.8b), com o corpo como veio. */
export async function pedirDesfazer(
  cena: Cena,
  id: string,
  {
    corpo = { justificativa: JUSTIFICATIVA_DE_DESFAZER },
    sessao = cena.sessao,
    chave = novaChave('desfazer'),
  }: Opcoes & { corpo?: object } = {},
): Promise<Response> {
  return postarEm(cena, sessao, { caminho: `/conciliacao/${id}/desfazer`, corpo, chave });
}

/** O corpo do 200, sem campo a mais. */
export function desfeitaDe(resposta: Response): Conciliada {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return z.object({ dados: ConciliacaoSchema }).strict().parse(resposta.body).dados;
}

export const desfazerOk = async (cena: Cena, id: string): Promise<Conciliada> =>
  desfeitaDe(await pedirDesfazer(cena, id));

/** Direto no banco, sem auditoria: para o cenário, sem gastar o limite de escritas da rota. */
export const desfazerConciliacao = async (cena: Cena, id: string): Promise<unknown> =>
  naSessao(cena, desfazendoConciliacao(cena, id));

/** Linhas numa importação só, no dia 10 da conta da cena. */
export const linhas = async (cena: Cena, ...centavos: readonly bigint[]): Promise<string[]> =>
  noExtrato(
    cena,
    centavos.map((valor) => ({ centavos: valor })),
  );

/** Uma tarifa (saída) ou um rendimento (entrada) pela rota. */
export async function avulsa(cena: Cena, centavos: bigint, dia = 10): Promise<string> {
  const saida = centavos < 0n;
  const { id } = await lancarOk(cena, {
    tipo: saida ? 'tarifa' : 'rendimento',
    contaId: cena.contaId,
    valor: decimal(saida ? -centavos : centavos),
    dataEfetiva: emDezembro(dia),
  });
  return id;
}

export async function avulsas(cena: Cena, ...centavos: readonly bigint[]): Promise<string[]> {
  const ids: string[] = [];
  for (const valor of centavos) ids.push(await avulsa(cena, valor));
  return ids;
}

export async function importacaoDa(
  linhaId: string,
): Promise<{ readonly id: string; readonly versao: number }> {
  const { rows } = await dono.query<{ id: string; versao: number }>(
    `select i.id, i.versao from importacoes_extrato i join extrato_linhas e on e.importacao_id = i.id
      where e.id = $1`,
    [linhaId],
  );
  const [importacao] = rows;
  if (importacao === undefined) throw new Error('linha sem importação');
  return importacao;
}

/** POST /importacoes/:id/desfazer da importação que trouxe a linha. */
export async function desfazerImportacao(cena: Cena, linhaId: string): Promise<Response> {
  const { id, versao } = await importacaoDa(linhaId);
  const corpo = { versao, justificativa: 'Importada na conta errada' };
  return agir(cena, { acao: 'desfazer', id, corpo });
}

export async function auditoriasDaConciliacao(empresa: string): Promise<unknown[]> {
  const { rows } = await dono.query<object>(
    `select acao, entidade_id as id, usuario_id as usuario, antes, depois from auditoria_logs
      where organizacao_id = $1 and entidade_tipo = 'conciliacao' order by auditoria_logs.id`,
    [empresa],
  );
  return rows;
}

export async function ativasNa(empresa: string): Promise<number> {
  const { rows } = await dono.query<{ quantas: number }>(
    `select count(*)::int as quantas from conciliacoes where organizacao_id = $1 and status = 'ativa'`,
    [empresa],
  );
  return rows[0]?.quantas ?? 0;
}

const INTOCADAS = [
  'titulos',
  'titulo_rateios',
  'parcelas',
  'contas_financeiras',
  'movimentacoes',
  'movimentacao_alocacoes',
  'movimentacao_classificacoes',
  'extrato_linhas',
  'importacoes_extrato',
  'importacao_linhas',
  'eventos_outbox',
];

/** Todas as colunas de tudo que conciliar não pode mudar. */
export async function conteudoDa(empresa: string): Promise<Record<string, unknown[]>> {
  const lido: Record<string, unknown[]> = {};
  for (const tabela of INTOCADAS) {
    const { rows } = await dono.query<{ linha: unknown }>(
      `select to_jsonb(t) as linha from ${tabela} t where organizacao_id = $1 order by to_jsonb(t)::text`,
      [empresa],
    );
    lido[tabela] = rows.map(({ linha }) => linha);
  }
  return lido;
}
