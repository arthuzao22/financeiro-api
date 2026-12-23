import { z } from 'zod';
import type { PedidoDeJob } from '../../../infra/jobs/tarefa-da-fila.js';

/** Fila do resumo diário: um pedido por dia, empresa e pessoa. */
export const FILA_DE_LEMBRETE = 'aprovacoes.enviar-lembrete';

/** Só ids e o dia (de Brasília) a que o resumo se refere: o envio relê o resto. */
export const PedidoDeLembrete = z.object({
  organizacaoId: z.uuid(),
  usuarioId: z.uuid(),
  data: z.iso.date(),
});
export type PedidoDeLembrete = z.infer<typeof PedidoDeLembrete>;

/** O mesmo dia, empresa e pessoa viram um job só, mesmo que o job diário rode de novo. */
export function jobDoLembrete({ organizacaoId, usuarioId, data }: PedidoDeLembrete): PedidoDeJob {
  return {
    fila: FILA_DE_LEMBRETE,
    dados: { organizacaoId, usuarioId, data },
    chaveUnica: `${data}:${organizacaoId}:${usuarioId}`,
  };
}
