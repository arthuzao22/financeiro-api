import { z } from 'zod';
import { TituloSchema } from '../../titulos/openapi/titulos.respostas.js';
import type { BaixaDto, BaixaRegistradaDto } from '../mappers/baixa.mapper.js';

export const DinheiroRespostaSchema = z
  .string()
  .meta({ pattern: '^(0|[1-9]\\d{0,12})\\.\\d{2}$' })
  .describe('String decimal sem sinal com 2 casas (ex.: "1500.00")');

const BaixaSchema = z.object({
  id: z.uuid().describe('Id da movimentação no livro'),
  parcelaId: z.uuid(),
  contaId: z.uuid(),
  dataEfetiva: z.iso.date(),
  valorPago: DinheiroRespostaSchema.describe('O que saiu da conta ou entrou nela'),
  principal: DinheiroRespostaSchema.describe('valorPago − multa − juros + desconto; só ele abate a parcela'),
  multa: DinheiroRespostaSchema,
  juros: DinheiroRespostaSchema,
  desconto: DinheiroRespostaSchema,
}) satisfies z.ZodType<BaixaDto>;

/** POST /titulos/:id/baixas. */
export const BaixaRegistradaSchema = z.object({
  baixa: BaixaSchema,
  titulo: TituloSchema.describe('O título depois da baixa'),
  cadastroAlterado: z
    .boolean()
    .describe(
      'true = nome, documento ou dados bancários da pessoa mudaram depois da primeira aprovação do título. A ' +
        'baixa foi gravada do mesmo jeito. Este fala da baixa que acabou de ser feita; o do titulo, do que ' +
        'ainda falta pagar (false quando a baixa o liquida). Avise se qualquer um dos dois for true. A ' +
        'repetição da chave devolve a resposta guardada; se ela já venceu, compara com o cadastro de agora. ' +
        'Sempre false ao receber',
    ),
}) satisfies z.ZodType<BaixaRegistradaDto>;
