import { z } from 'zod';
import { ACOES_DA_LINHA, SITUACOES_DA_LINHA } from '../../../domain/conciliacao/acoes-da-linha.js';
import { ACOES_DA_CONCILIACAO } from '../../../domain/conciliacao/conciliacao.maquina.js';
import type { LinhaDoExtratoDto } from '../mappers/linha-do-extrato.mapper.js';
import { ComSinalRespostaSchema } from './conciliacao.respostas.js';

const ConciliacaoDaLinhaSchema = z
  .object({
    id: z.uuid(),
    quantidadeDeLinhas: z.number().int().describe('Contando esta'),
    quantidadeDeMovimentacoes: z.number().int(),
    acoesPermitidas: z
      .array(z.enum(ACOES_DA_CONCILIACAO))
      .describe('desfazer = POST /conciliacao/{id}/desfazer: solta todas as linhas dela, não só esta'),
  })
  .strict();

/** Um item de GET /extratos. */
export const LinhaDoExtratoSchema = z
  .object({
    id: z.uuid(),
    contaId: z.uuid(),
    importacaoId: z.uuid(),
    data: z.iso.date(),
    valor: ComSinalRespostaSchema,
    descricao: z.string().describe('Como o banco escreveu; pode ser vazia'),
    documento: z.string().nullable().describe('O número do documento que o banco informou'),
    situacao: z.enum(SITUACOES_DA_LINHA),
    conciliacao: ConciliacaoDaLinhaSchema.nullable().describe('Só na conciliada'),
    acoesPermitidas: z
      .array(z.enum(ACOES_DA_LINHA))
      .describe(
        'Só na pendente. conciliar = POST /conciliacao; criar_movimentacao = ' +
          'POST /extratos/{linhaId}/criar-movimentacao, também com bancario.movimentar',
      ),
  })
  .strict() satisfies z.ZodType<LinhaDoExtratoDto>;
