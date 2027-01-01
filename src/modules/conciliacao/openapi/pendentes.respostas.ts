import { z } from 'zod';
import type { PendentesDto, PendentesNoLivroDto } from '../mappers/pendentes.mapper.js';

const QuantidadeSchema = z.number().int().nonnegative();

const PeriodoSchema = z.object({ inicio: z.iso.date(), fim: z.iso.date() }).strict();

const ContaNoExtratoSchema = z
  .object({
    contaId: z.uuid(),
    ativa: z.boolean(),
    periodo: PeriodoSchema.nullable().describe(
      'Da primeira à última linha já importada; null quando a conta não tem extrato',
    ),
    linhasPendentes: QuantidadeSchema,
  })
  .strict();

/** GET /conciliacao/pendentes. */
export const PendentesSchema = z
  .object({
    linhasPendentes: QuantidadeSchema.describe('Só das contas ativas: é o número do menu'),
    emContasInativas: z.object({ linhasPendentes: QuantidadeSchema }).strict(),
    contas: z.array(ContaNoExtratoSchema).describe('Todas, também as zeradas, caixa e inativas, por id'),
  })
  .strict() satisfies z.ZodType<PendentesDto>;

const ContaNoLivroSchema = z
  .object({
    contaId: z.uuid(),
    ativa: z.boolean(),
    movimentacoesPendentes: QuantidadeSchema,
    nascidasDoExtrato: QuantidadeSchema,
  })
  .strict();

/** GET /conciliacao/pendentes/livro. */
export const PendentesNoLivroSchema = z
  .object({
    movimentacoesPendentes: QuantidadeSchema.describe('Só das contas ativas'),
    nascidasDoExtrato: QuantidadeSchema.describe(
      'Já contadas em movimentacoesPendentes: criadas a partir de uma linha do extrato e depois desconciliadas. ' +
        'Só das contas ativas',
    ),
    emContasInativas: z.object({ movimentacoesPendentes: QuantidadeSchema }).strict(),
    contas: z.array(ContaNoLivroSchema).describe('Todas, também as zeradas, caixa e inativas, por id'),
  })
  .strict() satisfies z.ZodType<PendentesNoLivroDto>;
