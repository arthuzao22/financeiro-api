import { z } from 'zod';
import {
  STATUS_DA_CONCILIACAO,
  type StatusDaConciliacao,
} from '../../../domain/conciliacao/conciliacao.maquina.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { Prisma } from '../../../infra/db/generated/client.js';

export interface NovaConciliacao {
  readonly id: string;
  readonly organizacaoId: string;
  readonly contaId: string;
  readonly linhaIds: readonly string[];
  readonly movimentacaoIds: readonly string[];
  readonly criadaPor: string;
}

export interface ChaveDaConciliacao {
  readonly id: string;
  readonly organizacaoId: string;
}

export interface ConciliacaoGravada {
  readonly id: string;
  readonly contaId: string;
  readonly status: StatusDaConciliacao;
  readonly versao: number;
  readonly linhaIds: readonly string[];
  readonly movimentacaoIds: readonly string[];
  /** A soma de cada lado, com sinal. */
  readonly total: Dinheiro;
}

export interface ConciliacoesDaEmpresa {
  readonly organizacaoId: string;
  readonly ids: readonly string[];
}

/** Quantos itens ativos de cada lado. */
export interface TamanhoDaConciliacao {
  readonly id: string;
  readonly linhas: number;
  readonly movimentacoes: number;
}

const Tamanhos = z.array(
  z.object({ id: z.uuid(), linhas: z.number().int(), movimentacoes: z.number().int() }),
);
const Contas = z.array(z.object({ contaId: z.uuid() }));
const Gravadas = z.array(
  z.object({
    id: z.uuid(),
    contaId: z.uuid(),
    status: z.enum(STATUS_DA_CONCILIACAO),
    versao: z.number().int(),
    linhaIds: z.array(z.uuid()),
    movimentacaoIds: z.array(z.uuid()),
    total: z.string().transform((texto) => Dinheiro.deTextoComSinal(texto)),
  }),
);

/** `conciliacoes` e `conciliacao_itens` (09b), sempre em `comTenant`. Os itens só entram ao criar. */
export class ConciliacoesRepository {
  constructor(private readonly novoId: () => string) {}

  async criar(tx: Tx, nova: NovaConciliacao): Promise<void> {
    await this.criarVarias(tx, [nova]);
  }

  /**
   * Nascem `ativa`: as conciliações num comando e os itens de todas em outro. Item que já está em outra ativa
   * estoura `23505` (`conciliacao_itens_linha_uk`, `conciliacao_itens_movimentacao_uk`): quem chama traduz.
   */
  async criarVarias(tx: Tx, novas: readonly NovaConciliacao[]): Promise<void> {
    await tx.conciliacao.createMany({
      data: novas.map(({ id, organizacaoId, contaId, criadaPor }) => ({
        id,
        organizacaoId,
        contaId,
        criadaPor,
      })),
    });
    await tx.conciliacaoItem.createMany({ data: novas.flatMap((nova) => this.itensDa(nova)) });
  }

  /** A conta de uma conciliação nunca muda: serve para travá-la antes de mexer na conciliação. */
  async contaDa(tx: Tx, { id, organizacaoId }: ChaveDaConciliacao): Promise<string | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT c.conta_id AS "contaId" FROM conciliacoes c
       WHERE c.id = ${id}::uuid AND (c.organizacao_id = ${organizacaoId}::uuid) IS TRUE`;
    return Contas.parse(linhas)[0]?.contaId ?? null;
  }

  /**
   * Com os itens, ativos ou soltos, na ordem do id deles. `LATERAL` com `OFFSET 0` obriga a busca de um em um
   * pelo índice, e `IS TRUE` deixa só a chave primária, mesmo com a estatística de antes de a empresa encher.
   */
  async obter(tx: Tx, { id, organizacaoId }: ChaveDaConciliacao): Promise<ConciliacaoGravada | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT c.id, c.conta_id AS "contaId", c.status, c.versao, t.*
        FROM conciliacoes c
       CROSS JOIN LATERAL (
         SELECT array_agg(i.linha ORDER BY i.id) FILTER (WHERE i.linha IS NOT NULL) AS "linhaIds",
                array_agg(i.mov ORDER BY i.id) FILTER (WHERE i.mov IS NOT NULL) AS "movimentacaoIds",
                sum(l.valor)::text AS total
           FROM (SELECT i.id, i.extrato_linha_id AS linha, i.movimentacao_id AS mov FROM conciliacao_itens i
                  WHERE i.organizacao_id = ${organizacaoId}::uuid AND i.conciliacao_id = c.id OFFSET 0) i
           LEFT JOIN LATERAL (SELECT e.valor FROM extrato_linhas e
                               WHERE e.id = i.linha AND (e.organizacao_id = ${organizacaoId}::uuid) IS TRUE
                              OFFSET 0) l ON true) t
       WHERE c.id = ${id}::uuid AND (c.organizacao_id = ${organizacaoId}::uuid) IS TRUE`;
    return Gravadas.parse(linhas)[0] ?? null;
  }

  /** De todas numa consulta só. A desfeita não tem item ativo: não vem. */
  async tamanhosDas(tx: Tx, { organizacaoId, ids }: ConciliacoesDaEmpresa): Promise<TamanhoDaConciliacao[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT i.conciliacao_id AS id, count(i.extrato_linha_id)::int AS linhas,
             count(i.movimentacao_id)::int AS movimentacoes
        FROM conciliacao_itens i
       WHERE i.organizacao_id = ${organizacaoId}::uuid AND i.conciliacao_id = ANY(${[...ids]}::uuid[])
         AND i.ativo
       GROUP BY i.conciliacao_id`;
    return Tamanhos.parse(linhas);
  }

  /** Último comando da transação: antecipa o que o COMMIT conferiria (soma e linha anulada). */
  async conferir(tx: Tx): Promise<void> {
    await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
  }

  private itensDa(nova: NovaConciliacao): Prisma.ConciliacaoItemCreateManyInput[] {
    const { id: conciliacaoId, organizacaoId, contaId, linhaIds, movimentacaoIds } = nova;
    const comum = { organizacaoId, conciliacaoId, contaId };
    return [
      ...linhaIds.map((extratoLinhaId) => ({ ...comum, id: this.novoId(), extratoLinhaId })),
      ...movimentacaoIds.map((movimentacaoId) => ({ ...comum, id: this.novoId(), movimentacaoId })),
    ];
  }
}
