import { z } from 'zod';
import { SENTIDOS } from '../../../domain/baixas/movimentacao.js';
import { STATUS_DA_PARCELA } from '../../../domain/titulos/parcela.maquina.js';
import { STATUS_DO_TITULO } from '../../../domain/titulos/titulo.maquina.js';
import type { EstornoDto } from '../mappers/estorno.mapper.js';
import { DinheiroRespostaSchema } from './baixas.respostas.js';

const ParcelaEstornadaSchema = z
  .object({
    id: z.uuid(),
    status: z
      .enum(STATUS_DA_PARCELA)
      .describe('aberta, ou parcial se sobrou outra baixa; na repetição, o estado de agora'),
    principalEstornado: DinheiroRespostaSchema.describe('O que voltou a ser devido por este estorno'),
    valorBaixado: DinheiroRespostaSchema.describe('O principal que as outras baixas ainda pagam'),
  })
  .strict();

const TituloEstornadoSchema = z
  .object({
    id: z.uuid(),
    status: z
      .enum(STATUS_DO_TITULO)
      .describe('O liquidado volta para aberto; na repetição, o estado de agora'),
    versao: z.number().int().describe('Sobe uma vez por estorno, mesmo no título que já estava aberto'),
    cadastroAlterado: z
      .boolean()
      .describe(
        'true = nome, documento ou dados bancários da pessoa mudaram depois da primeira aprovação deste ' +
          'título: confira antes de pagar de novo. Sempre false ao receber',
      ),
    parcelas: z.array(ParcelaEstornadaSchema).describe('Só as que a movimentação pagou, por id'),
  })
  .strict();

/** POST /movimentacoes/:id/estornar. */
export const EstornoSchema = z
  .object({
    estorno: z
      .object({
        id: z.uuid().describe('Id do estorno no livro'),
        estornoDeId: z.uuid().describe('A movimentação original'),
        contaId: z.uuid().describe('A mesma da original'),
        dataEfetiva: z.iso.date(),
        valor: DinheiroRespostaSchema.describe('O total da original'),
        sentido: z.enum(SENTIDOS).describe('O contrário da original: entrada desfaz pagamento'),
        descricao: z.string().describe('"Estorno: " e a descrição da original, até 200 caracteres'),
      })
      .strict(),
    titulos: z
      .array(TituloEstornadoSchema)
      .describe('Todos os que a movimentação pagou, por id; o resto deles, em GET /titulos/{id}'),
  })
  .strict() satisfies z.ZodType<EstornoDto>;
