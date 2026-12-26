import { z } from 'zod';
import { STATUS_DO_TITULO } from '../../../domain/titulos/titulo.maquina.js';
import type { BaixaMultiplaDto } from '../mappers/baixa-multipla.mapper.js';
import { DinheiroRespostaSchema } from './baixas.respostas.js';

const ParcelaBaixadaSchema = z
  .object({
    tituloId: z.uuid(),
    parcelaId: z.uuid(),
    valorPago: DinheiroRespostaSchema.describe('A parte desta parcela no movimento'),
    principal: DinheiroRespostaSchema.describe(
      'valorPago − multa − juros + desconto; só ele abate a parcela',
    ),
    multa: DinheiroRespostaSchema,
    juros: DinheiroRespostaSchema,
    desconto: DinheiroRespostaSchema,
  })
  .strict();

/** POST /baixas. */
export const BaixaMultiplaSchema = z
  .object({
    baixa: z
      .object({
        id: z.uuid().describe('Id da movimentação no livro, uma para todas as parcelas'),
        contaId: z.uuid(),
        dataEfetiva: z.iso.date(),
        valorPago: DinheiroRespostaSchema.describe('O total que saiu da conta ou entrou nela'),
        descricao: z.string().describe('O texto gravado no livro'),
        parcelas: z.array(ParcelaBaixadaSchema).describe('Na ordem do corpo'),
      })
      .strict(),
    titulos: z
      .array(
        z
          .object({
            id: z.uuid(),
            status: z.enum(STATUS_DO_TITULO),
            versao: z.number().int().describe('Sobe uma vez por baixa, com uma ou mais parcelas'),
            cadastroAlterado: z
              .boolean()
              .describe(
                'true = nome, documento ou dados bancários da pessoa mudaram depois da primeira aprovação ' +
                  'deste título. A baixa foi gravada do mesmo jeito. Vale também para o título que ela ' +
                  'liquidou. Sempre false ao receber',
              ),
          })
          .strict(),
      )
      .describe('Os títulos depois da baixa, na ordem do corpo; o resto deles, em GET /titulos/{id}'),
  })
  .strict() satisfies z.ZodType<BaixaMultiplaDto>;
