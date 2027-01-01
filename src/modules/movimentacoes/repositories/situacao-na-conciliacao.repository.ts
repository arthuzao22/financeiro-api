import { z } from 'zod';
import {
  SITUACOES_NA_CONCILIACAO,
  type SituacaoNaConciliacao,
} from '../../../domain/conciliacao/situacao-da-movimentacao.js';
import type { Tx } from '../../../infra/db/banco.js';
import { consultarPorConjunto } from '../../../infra/db/consulta-por-conjunto.js';
import type { PeriodoDoExtrato } from '../services/periodos-do-extrato.js';
import {
  type ConsultaDoLivro,
  ordemDaPagina,
  recorteDoLivro,
} from './listagem-de-movimentacoes.repository.js';
import {
  comSituacao,
  conjuntosDaSituacao,
  daEmpresa,
  daPagina,
  type LinhasJaLidas,
  SITUACAO,
} from './situacao-na-conciliacao.sql.js';

interface ComPeriodos {
  /** De todas as contas da empresa que têm extrato. */
  readonly periodos: readonly PeriodoDoExtrato[];
}

export interface PaginaPorSituacao extends ComPeriodos {
  readonly consulta: ConsultaDoLivro;
  readonly situacao: SituacaoNaConciliacao;
}

const Contagens = z.array(
  z.object({
    contaId: z.uuid(),
    pendentes: z.number().int().nonnegative(),
    nascidasDoExtrato: z.number().int().nonnegative(),
  }),
);
export type PendentesDaConta = z.infer<typeof Contagens>[number];

const Situacoes = z.array(z.object({ id: z.uuid(), situacao: z.enum(SITUACOES_NA_CONCILIACAO) }));
export type MovimentacaoComSituacao = z.infer<typeof Situacoes>[number];

const Ids = z.array(z.object({ id: z.uuid() }));

/** A situação de cada movimentação na conciliação, sempre em `comTenant` e pela empresa no `WHERE`. */
export class SituacaoNaConciliacaoRepository {
  /** Lê o livro da empresa. A conta sem pendente não vem. */
  async pendentesPorConta(
    tx: Tx,
    { organizacaoId, periodos }: ComPeriodos & { readonly organizacaoId: string },
  ): Promise<PendentesDaConta[]> {
    const fontes = daEmpresa({ organizacaoId });
    const linhas = await consultarPorConjunto(
      tx,
      async () => tx.$queryRaw<unknown[]>`
        ${conjuntosDaSituacao(fontes, periodos)}
        SELECT m.conta_id AS "contaId", count(*)::int AS pendentes,
               (count(*) FILTER (WHERE m.origem = 'conciliacao'))::int AS "nascidasDoExtrato"
          ${comSituacao(fontes)}
         WHERE m.organizacao_id = ${organizacaoId}::uuid AND ${SITUACAO} = 'pendente'
         GROUP BY m.conta_id`,
    );
    return Contagens.parse(linhas);
  }

  /** Só os ids da página, com os outros filtros e o cursor da consulta. Lê o livro da empresa, ou o da conta. */
  async idsDaPagina(tx: Tx, { periodos, consulta, situacao }: PaginaPorSituacao): Promise<string[]> {
    const { organizacaoId, filtros } = consulta;
    const fontes = daEmpresa({ organizacaoId, contaId: filtros.contaId });
    const linhas = await consultarPorConjunto(
      tx,
      async () => tx.$queryRaw<unknown[]>`
        ${conjuntosDaSituacao(fontes, periodos)}
        SELECT m.id ${comSituacao(fontes)}
         WHERE ${recorteDoLivro(consulta)} AND ${SITUACAO} = ${situacao} ${ordemDaPagina(consulta)}`,
    );
    return Ids.parse(linhas).map(({ id }) => id);
  }

  /** A de cada linha já lida, sem reler o livro nem as conciliações. */
  async das(tx: Tx, { periodos, ...lidas }: LinhasJaLidas & ComPeriodos): Promise<MovimentacaoComSituacao[]> {
    const fontes = daPagina(lidas);
    const linhas = await tx.$queryRaw<unknown[]>`
      ${conjuntosDaSituacao(fontes, periodos)}
      SELECT m.id, ${SITUACAO} AS situacao ${comSituacao(fontes)}`;
    return Situacoes.parse(linhas);
  }
}
