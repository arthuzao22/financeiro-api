import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { banco, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { cenario } from '../../equipe/__tests__/cenario-de-equipe.js';
import { TituloSchema } from '../openapi/titulos.respostas.js';

/**
 * Apoio dos testes de /titulos (S4.3) no Postgres real. Cada teste cria a própria empresa com uma
 * pessoa, uma linha da DRE, duas categorias analíticas, um centro de custo e uma conta.
 */

export const ROTA = '/api/v1/titulos';

export const TituloResposta = z.object({ dados: TituloSchema.strict() }).strict();
export type Titulo = z.infer<typeof TituloSchema>;

export interface Referencias {
  readonly empresa: string;
  readonly usuarioId: string;
  readonly sessao: SessaoWeb;
  readonly pessoaId: string;
  readonly categorias: readonly [string, string];
  readonly centroId: string;
  readonly contaId: string;
}

async function inserirReferencias(
  empresa: string,
): Promise<Omit<Referencias, 'empresa' | 'usuarioId' | 'sessao'>> {
  const [pessoaId, linhaDre, cat1, cat2, centroId, contaId] = Array.from({ length: 6 }, () => novoUuidV7());
  await banco.comSistema(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO pessoas (id, organizacao_id, tipo_pessoa, nome, eh_fornecedor)
      VALUES (${pessoaId}::uuid, ${empresa}::uuid, 'pj', 'Fornecedor X', true)`;
    await tx.$executeRaw`
      INSERT INTO linhas_dre (id, organizacao_id, codigo, nome, ordem, tipo, sinal)
      VALUES (${linhaDre}::uuid, ${empresa}::uuid, 'despesas', 'Despesas', 10, 'soma', 'negativo')`;
    await tx.$executeRaw`
      INSERT INTO categorias (id, organizacao_id, codigo, nome, natureza, analitica, linha_dre_id)
      VALUES (${cat1}::uuid, ${empresa}::uuid, '3.01', 'Aluguel', 'despesa', true, ${linhaDre}::uuid),
             (${cat2}::uuid, ${empresa}::uuid, '3.02', 'Energia', 'despesa', true, ${linhaDre}::uuid)`;
    await tx.$executeRaw`
      INSERT INTO centros_custo (id, organizacao_id, codigo, nome)
      VALUES (${centroId}::uuid, ${empresa}::uuid, 'ADM', 'Administrativo')`;
    await tx.$executeRaw`
      INSERT INTO contas_financeiras (id, organizacao_id, tipo, nome, saldo_inicial, data_saldo_inicial, saldo_atual)
      VALUES (${contaId}::uuid, ${empresa}::uuid, 'caixa', 'Caixa', 0, '2026-12-01', 0)`;
  });
  return {
    pessoaId: pessoaId ?? '',
    categorias: [cat1 ?? '', cat2 ?? ''],
    centroId: centroId ?? '',
    contaId: contaId ?? '',
  };
}

export async function referencias(app: Express): Promise<Referencias> {
  const { empresa, ator, sessao } = await cenario(app);
  return { empresa, usuarioId: ator.usuarioId, sessao, ...(await inserirReferencias(empresa)) };
}

/** Uma parcela de R$ 1.500,00 em 15/01/2027, uma categoria. */
export function corpoSimples(ref: Referencias): Record<string, unknown> {
  return {
    tipo: 'pagar',
    pessoaId: ref.pessoaId,
    descricao: 'Aluguel de dezembro',
    competencia: '2026-12',
    parcelamento: {
      modo: 'partes_iguais',
      valorTotal: '1500.00',
      quantidade: 1,
      primeiroVencimento: '2027-01-15',
      intervalo: { unidade: 'meses', quantidade: 1 },
    },
    rateio: { modo: 'valor', linhas: [{ categoriaId: ref.categorias[0], valor: '1500.00' }] },
  };
}

export async function criar(app: Express, sessao: SessaoWeb, corpo: object): Promise<Response> {
  return request(app)
    .post(ROTA)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', novaChave('titulos'))
    .send(corpo);
}

export function tituloDe(resposta: Response): Titulo {
  return TituloResposta.parse(resposta.body).dados;
}

export interface LinhaDeAuditoria {
  readonly acao: string;
  readonly depois: unknown;
}

export async function auditoriasDo(id: string): Promise<LinhaDeAuditoria[]> {
  return banco.comSistema(
    async (tx) => tx.$queryRaw<LinhaDeAuditoria[]>`
      SELECT acao, depois FROM auditoria_logs
       WHERE entidade_tipo = 'titulo' AND entidade_id = ${id}::uuid ORDER BY created_at, id`,
  );
}

export async function titulosDaEmpresa(organizacaoId: string): Promise<number> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM titulos WHERE organizacao_id = ${organizacaoId}::uuid`,
  );
  return linha?.total ?? 0;
}
