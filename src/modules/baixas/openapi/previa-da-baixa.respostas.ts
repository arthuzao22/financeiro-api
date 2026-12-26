import { z } from 'zod';
import type { PreviaDaBaixaDto } from '../mappers/previa-da-baixa.mapper.js';
import { DinheiroRespostaSchema } from './baixas.respostas.js';

/**
 * O enum é o mesmo do 422 da baixa. Na prévia só ocorre `encargos_exigem_aprovacao`: no título aprovado, o
 * sugerido é o previsto pela regra da parcela, que sempre cabe.
 */
const AcimaSchema = z.object({
  codigo: z
    .enum(['baixa_acima_do_aprovado', 'encargos_exigem_aprovacao'])
    .describe(
      'O código da recusa da baixa com a multa e os juros sugeridos. Na prévia só ocorre ' +
        'encargos_exigem_aprovacao; a lista é a mesma do 422 da baixa',
    ),
  limite: DinheiroRespostaSchema.describe(
    'O acumulado da parcela, com as baixas anteriores: não é o que ainda cabe. Para isso, use maximo',
  ),
  informado: DinheiroRespostaSchema.describe(
    'Multa e juros das baixas anteriores da parcela mais os sugeridos',
  ),
  excesso: DinheiroRespostaSchema.describe('informado − limite'),
  totalComEncargos: DinheiroRespostaSchema.optional().describe(
    'O valor do título mais multa e juros de todas as parcelas. Só em encargos_exigem_aprovacao',
  ),
});

const LimiteSchema = z.object({
  maximo: DinheiroRespostaSchema.describe(
    'A maior soma de multa e juros que esta baixa aceita sem nova aprovação, com o principal e a data ' +
      'desta prévia; já desconta o pago antes na parcela. 0.00 = nenhum encargo. Vem mesmo sem encargo ' +
      'sugerido',
  ),
  acima: AcimaSchema.nullable().describe(
    'null = a multa e os juros sugeridos cabem. Senão, a baixa com eles seria recusada: codigo e os mesmos ' +
      'detalhes da recusa 422',
  ),
});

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
  descontoSemJustificativa: DinheiroRespostaSchema.nullable().describe(
    'Ao receber, o maior desconto que a baixa aceita sem justificativa, com o principal e a data desta ' +
      'prévia: acima dele, mande justificativa. Mudou o principal ou a data, peça outra prévia. null = a ' +
      'pagar: nunca é exigida',
  ),
  cadastroAlterado: z
    .boolean()
    .describe(
      'true = nome, documento ou dados bancários da pessoa mudaram depois da primeira aprovação do título: ' +
        'avise antes de pagar. Não impede a baixa. Sempre false ao receber',
    ),
  limite: LimiteSchema.nullable().describe(
    'O limite de multa e juros ao pagar. null = nada limita: o título é a receber ou, sem ter passado por ' +
      'aprovação, nenhuma regra de aprovação o alcança, nem com multa e juros. Não é garantia: ' +
      'quem decide é a baixa',
  ),
}) satisfies z.ZodType<PreviaDaBaixaDto>;
