import { z } from 'zod';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Prisma } from '../../../infra/db/generated/client.js';

/** O que a aprovação de multa e juros acima do limite diz da parcela agora (D72 a, D74). */
export interface ExcessoDaParcela {
  /** O maior teto aprovado e não derrubado; `null` = nenhum. */
  readonly tetoAprovado: Dinheiro | null;
  /** O pedido que aguarda decisão. */
  readonly pendente: { readonly solicitacaoId: string; readonly teto: Dinheiro } | null;
}

export const LinhaDoExcessoDaParcela = z.object({
  teto_aprovado: z.string().nullable(),
  pendente: z.object({ solicitacaoId: z.uuid(), teto: z.string() }).nullable(),
});

/**
 * `teto_aprovado` e `pendente` de cada parcela do título que já teve pedido, numa leitura só. É projeção, como
 * a aprovação do título: quem decide o limite da baixa lê os tetos pelo `PedidosDeExcessoService`.
 */
export const excessosDoTitulo = (titulo: {
  readonly organizacaoId: string;
  readonly id: string;
}): Prisma.Sql => Prisma.sql`
  SELECT parcela_id,
         (max(teto_encargos) FILTER (WHERE status = 'aprovada' AND teto_derrubado_em IS NULL))::text
           AS teto_aprovado,
         jsonb_agg(jsonb_build_object('solicitacaoId', id, 'teto', teto_encargos::text))
           FILTER (WHERE status = 'pendente') -> 0 AS pendente
    FROM solicitacoes_aprovacao
   WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND titulo_id = ${titulo.id}::uuid
     AND parcela_id IS NOT NULL
   GROUP BY parcela_id`;

export function excessoDaParcelaDe(linha: z.infer<typeof LinhaDoExcessoDaParcela>): ExcessoDaParcela {
  const { teto_aprovado: teto, pendente } = linha;
  return {
    tetoAprovado: teto === null ? null : Dinheiro.deTexto(teto),
    pendente: pendente === null ? null : { ...pendente, teto: Dinheiro.deTexto(pendente.teto) },
  };
}
