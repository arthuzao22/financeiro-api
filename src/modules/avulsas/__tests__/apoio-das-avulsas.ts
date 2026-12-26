// Apoio de POST /transferencias e POST /movimentacoes pela rota (S6.8c, S6.8d; D84). A cena tem a conta A
// (`contaId`), com R$ 10.000,00, e a B (`outraContaId`), com R$ 500,00. Dinheiro em centavos.
import type { Express } from 'express';
import type { Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { inserirRegra, type NovaRegra, porPapel } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono, inserirCategoria } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { assinar, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { cenaBancaria, type CenaBancaria } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { semGravar } from '../../baixas/__tests__/apoio-do-comprovante.js';
import { centavosEm } from '../../baixas/__tests__/apoio-do-estorno.js';
import { postarEm } from '../../baixas/__tests__/apoio-do-teto.js';
import type { RecusaDaBaixa } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { AvulsaSchema, TransferenciaSchema } from '../openapi/avulsas.respostas.js';

export const DIA = '2026-12-20';
export const JUSTIFICATIVA = 'Contagem do caixa';

export interface Cena extends CenaBancaria {
  /** `categoriaId` é a financeira; esta, a do ajuste. */
  readonly patrimonialId: string;
}

export async function novaCena(app: Express): Promise<Cena> {
  const cena = await cenaBancaria(app);
  return { ...cena, patrimonialId: await novaPatrimonial(cena.empresa) };
}

export const novaPatrimonial = async (organizacaoId: string, paiId: string | null = null): Promise<string> =>
  inserirCategoria({ organizacaoId, natureza: 'patrimonial', analitica: true, paiId });

export interface Opcoes {
  readonly sessao?: SessaoWeb;
  readonly chave?: string;
}

/** Sem o que vier em `corpo`: R$ 1.500,00 de A para B, em 20/12/2026 (cenário 1). */
export async function transferir(cena: Cena, corpo: object = {}, opcoes: Opcoes = {}): Promise<Response> {
  const { sessao = cena.sessao, chave = novaChave('transferencia') } = opcoes;
  const { contaId: contaOrigemId, outraContaId: contaDestinoId } = cena;
  const base = { contaOrigemId, contaDestinoId, valor: '1500.00', dataEfetiva: DIA };
  return postarEm(cena, sessao, { caminho: '/transferencias', corpo: { ...base, ...corpo }, chave });
}

/** Sem o que vier em `corpo`: tarifa de R$ 10,90 em A, em 20/12/2026. */
export async function lancar(cena: Cena, corpo: object = {}, opcoes: Opcoes = {}): Promise<Response> {
  const { sessao = cena.sessao, chave = novaChave('avulsa') } = opcoes;
  const { contaId, categoriaId } = cena;
  const base = { tipo: 'tarifa', contaId, valor: '10.90', dataEfetiva: DIA, descricao: 'Cesta', categoriaId };
  return postarEm(cena, sessao, { caminho: '/movimentacoes', corpo: { ...base, ...corpo }, chave });
}

/** O corpo de um ajuste em A, de saída se nada mais vier. */
export const ajuste = ({ patrimonialId }: Cena, corpo: object = {}): object => ({
  tipo: 'ajuste_saldo',
  sentido: 'saida',
  categoriaId: patrimonialId,
  justificativa: JUSTIFICATIVA,
  ...corpo,
});

export type Transferida = z.infer<typeof TransferenciaSchema>;
export type Lancada = z.infer<typeof AvulsaSchema>;

/** O corpo do 201, sem campo a mais. */
function dadosDe<T>(resposta: Response, schema: z.ZodType<T>): T {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  return z.object({ dados: schema }).strict().parse(resposta.body).dados;
}

export const transferidaDe = (resposta: Response): Transferida => dadosDe(resposta, TransferenciaSchema);
export const lancadaDe = (resposta: Response): Lancada => dadosDe(resposta, AvulsaSchema);

export const transferirOk = async (cena: Cena, corpo: object = {}): Promise<Transferida> =>
  transferidaDe(await transferir(cena, corpo));
export const lancarOk = async (cena: Cena, corpo: object = {}): Promise<Lancada> =>
  lancadaDe(await lancar(cena, corpo));

/** O erro, com a prova de que nada mudou na empresa. */
export const transferenciaRecusada = async (
  cena: Cena,
  corpo: object = {},
  opcoes: Opcoes = {},
): Promise<RecusaDaBaixa> => semGravar(cena, async () => transferir(cena, corpo, opcoes));
export const avulsaRecusada = async (
  cena: Cena,
  corpo: object = {},
  opcoes: Opcoes = {},
): Promise<RecusaDaBaixa> => semGravar(cena, async () => lancar(cena, corpo, opcoes));

/** Os saldos de A e de B no banco. */
export const saldos = async ({ contaId, outraContaId }: Cena): Promise<bigint[]> => [
  await centavosEm(contaId),
  await centavosEm(outraContaId),
];

export async function comCorte(contaId: string, data: string): Promise<void> {
  await dono.query('update contas_financeiras set data_saldo_inicial = $2 where id = $1', [contaId, data]);
}

export interface Auditada {
  readonly acao: string;
  readonly entidade: string;
  readonly usuario: string;
  readonly depois: unknown;
}

/** As auditorias de movimentação da empresa, na ordem em que nasceram. */
export async function auditoriasNa(empresa: string): Promise<Auditada[]> {
  const { rows } = await dono.query<Auditada>(
    `select acao, entidade_id as entidade, usuario_id as usuario, depois from auditoria_logs
      where organizacao_id = $1 and entidade_tipo = 'movimentacao' order by id`,
    [empresa],
  );
  return rows;
}

/** A cena com o módulo de aprovações, sem regra nenhuma. */
export async function cenaComAprovacoes(app: Express): Promise<Cena & { readonly aprovacoesId: string }> {
  const cena = await novaCena(app);
  // A empresa só pode ter uma assinatura vigente: a nova dá os dois módulos.
  await dono.query('delete from assinaturas_plataforma where id = $1', [cena.assinaturaId]);
  const modulos = ['bancario', 'aprovacoes'] as const;
  const assinaturaId = await assinar({ organizacaoId: cena.empresa }, { modulos });
  return { ...cena, assinaturaId, aprovacoesId: assinaturaId };
}

/** A partir de R$ 5.000,00, sem o que vier em `dados`. */
export const novaRegra = async ({ empresa }: Cena, dados: Partial<NovaRegra> = {}): Promise<string> => {
  const niveis = [porPapel(1, 1, 'aprovador')];
  return (await inserirRegra({ organizacaoId: empresa, valorMinimo: '5000.00', niveis, ...dados })).id;
};
