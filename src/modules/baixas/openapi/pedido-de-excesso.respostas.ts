import { z } from 'zod';
import type { PedidoDeExcessoDto, SolicitacaoDeExcessoDto } from '../mappers/pedido-de-excesso.mapper.js';

const SolicitacaoDeExcessoSchema = z.object({
  id: z.uuid().describe('O pedido, como em GET /aprovacoes e GET /titulos/{id}/aprovacoes'),
  parcelaId: z.uuid(),
  regra: z.object({ id: z.uuid(), nome: z.string() }).describe('A regra por onde a aprovação corre'),
  quantidadeDeNiveis: z.number().int(),
  previsto: z.string().describe('String decimal; multa e juros calculados pela regra do título'),
  limite: z.string().describe('String decimal; multa e juros que a parcela aceita sem este pedido'),
  teto: z.string().describe('String decimal; soma de multa e juros da parcela que se pede para pagar'),
  excesso: z.string().describe('String decimal; teto menos limite'),
  abertaEm: z.iso.datetime(),
}) satisfies z.ZodType<SolicitacaoDeExcessoDto>;

/** POST /titulos/:id/baixas/excesso. */
export const PedidoDeExcessoSchema = z.object({
  nova: z.boolean().describe('false = já havia um pedido igual pendente, e é ele que volta'),
  solicitacao: SolicitacaoDeExcessoSchema,
}) satisfies z.ZodType<PedidoDeExcessoDto>;
