import { z } from 'zod';
import { TIPOS_DE_CONTA_FINANCEIRA } from '../../../domain/contas-financeiras/tipo-de-conta-financeira.js';
import { ACOES_DA_CONTA, type ContaFinanceiraDto } from '../mappers/conta.mapper.js';

// Respostas de /contas para o contrato. O `satisfies` quebra a compilação se o mapper passar a
// devolver um campo obrigatório que o contrato não descreve.

const DinheiroComSinalRespostaSchema = z
  .string()
  .meta({ pattern: '^-?(0|[1-9]\\d{0,12})\\.\\d{2}$' })
  .describe('String decimal com sinal e 2 casas (ex.: "-1500.00"); nunca "-0.00"');

export const ContaFinanceiraSchema = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DE_CONTA_FINANCEIRA),
  nome: z.string(),
  bancoCodigo: z.string().nullable().describe('Código COMPE (3 dígitos); null sem dados bancários'),
  agencia: z.string().nullable(),
  conta: z.string().nullable(),
  saldoInicial: DinheiroComSinalRespostaSchema.describe('Saldo na abertura do dia de corte'),
  dataSaldoInicial: z.iso.date().describe('Dia de corte (hoje ou passado no fuso da empresa)'),
  saldoAtual: DinheiroComSinalRespostaSchema.describe(
    'Saldo inicial + movimentações efetivas a partir do dia de corte (sem livro até a S6: igual ao inicial)',
  ),
  emUso: z
    .boolean()
    .describe(
      'Com uso (movimentação; extrato a partir da S7), tipo, saldo inicial e data de corte não mudam',
    ),
  ativo: z.boolean(),
  versao: z.number().int().describe('Enviada de volta em PATCH, desativar e ativar (trava otimista)'),
  criadoEm: z.iso.datetime(),
  acoesPermitidas: z
    .array(z.enum(ACOES_DA_CONTA))
    .describe('Vazia sem cadastros.gerenciar; desativar só com saldoAtual zero'),
}) satisfies z.ZodType<ContaFinanceiraDto>;
