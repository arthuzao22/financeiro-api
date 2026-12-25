import { z } from 'zod';
import type { ExcessoPedido } from '../../../domain/aprovacoes/excesso-pedido.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Prisma } from '../../../infra/db/generated/client.js';

/** O pedido de excesso com a parcela dele. */
export interface ExcessoLido extends ExcessoPedido {
  /** Como está agora; os valores do pedido são os da hora em que ele abriu. */
  readonly parcela: {
    readonly id: string;
    readonly numero: number;
    readonly vencimento: string;
    readonly valor: Dinheiro;
  };
  /** Todos que pediram desde a última decisão da parcela (D74 d); nenhum deles decide. */
  readonly solicitantesIds: readonly string[];
  /** Quando uma mudança do título derrubou o teto aprovado (D72 b, D75 f); `null` = não caiu. */
  readonly tetoDerrubadoEm: string | null;
}

export const LinhaDoExcesso = z.object({
  parcela_id: z.uuid(),
  numero: z.number().int(),
  vencimento: z.iso.date(),
  valor: z.string(),
  previsto: z.string(),
  limite: z.string(),
  teto: z.string(),
  solicitantes: z.array(z.uuid()).min(1),
  teto_derrubado_em: z.iso.datetime().nullable(),
});

/** A coluna `excesso` da solicitação `s` com a parcela `pe` (`PARCELA_DO_EXCESSO`); nula na do título. */
export const EXCESSO = Prisma.sql`CASE WHEN s.parcela_id IS NOT NULL THEN
         jsonb_build_object('parcela_id', s.parcela_id, 'numero', pe.numero, 'vencimento', pe.vencimento,
                            'valor', pe.valor::text, 'previsto', s.previsto_encargos::text,
                            'limite', s.limite_encargos::text, 'teto', s.teto_encargos::text,
                            'solicitantes', s.solicitantes,
                            'teto_derrubado_em', to_char(s.teto_derrubado_em AT TIME ZONE 'UTC',
                                                         'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) END AS excesso`;

export const PARCELA_DO_EXCESSO = Prisma.sql`LEFT JOIN parcelas pe
          ON pe.organizacao_id = s.organizacao_id AND pe.id = s.parcela_id`;

export function excessoDe(linha: z.infer<typeof LinhaDoExcesso> | null): ExcessoLido | null {
  if (linha === null) return null;
  const { parcela_id: id, numero, vencimento } = linha;
  return {
    parcela: { id, numero, vencimento, valor: Dinheiro.deTexto(linha.valor) },
    previsto: Dinheiro.deTexto(linha.previsto),
    limite: Dinheiro.deTexto(linha.limite),
    teto: Dinheiro.deTexto(linha.teto),
    solicitantesIds: linha.solicitantes,
    tetoDerrubadoEm: linha.teto_derrubado_em,
  };
}
