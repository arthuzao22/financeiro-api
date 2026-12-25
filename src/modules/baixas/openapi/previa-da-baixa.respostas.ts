import { z } from 'zod';
import type { PreviaDaBaixaDto } from '../mappers/previa-da-baixa.mapper.js';
import { DinheiroRespostaSchema } from './baixas.respostas.js';

/** GET /titulos/:id/baixas/previa. */
export const PreviaDaBaixaSchema = z.object({
  versao: z.number().int().describe('A do título nesta leitura; reenvie na baixa'),
  parcelaId: z.uuid(),
  dataEfetiva: z.iso.date().describe('A pedida ou, sem ela, hoje no fuso da empresa'),
  saldo: DinheiroRespostaSchema.describe('O que falta da parcela, antes desta baixa'),
  principal: DinheiroRespostaSchema.describe('O que esta baixa abate da parcela'),
  multa: DinheiroRespostaSchema.describe('Calculada pela regra da parcela'),
  juros: DinheiroRespostaSchema.describe('Calculados pela regra da parcela'),
  desconto: DinheiroRespostaSchema.describe('Só para quem quita a parcela inteira de uma vez, no prazo'),
  valorPago: DinheiroRespostaSchema.describe('principal + multa + juros − desconto'),
  cadastroAlterado: z
    .boolean()
    .describe(
      'true = nome, documento ou dados bancários da pessoa mudaram depois da primeira aprovação do título: ' +
        'avise antes de pagar. Não impede a baixa. Sempre false ao receber',
    ),
}) satisfies z.ZodType<PreviaDaBaixaDto>;
