import { z } from 'zod';
import { ACOES_DA_AVULSA_NO_PAINEL } from '../../../domain/baixas/acoes-da-movimentacao.js';
import { TIPOS_DE_AVULSA } from '../../../domain/baixas/avulsa.js';
import { SENTIDOS } from '../../../domain/baixas/movimentacao.js';
import type { AvulsaDto } from '../mappers/avulsa.mapper.js';
import type { TransferenciaDto } from '../mappers/transferencia.mapper.js';

const DinheiroRespostaSchema = z
  .string()
  .meta({ pattern: '^(0|[1-9]\\d{0,12})\\.\\d{2}$' })
  .describe('String decimal sem sinal com 2 casas (ex.: "1500.00")');

const AcoesSchema = z
  .array(z.enum(ACOES_DA_AVULSA_NO_PAINEL))
  .describe(
    'estornar = POST /movimentacoes/{id}/estornar; exige também baixas.estornar e titulos.ver. ' +
      'Só ofereça o que vier aqui',
  );

const PernaSchema = z
  .object({ id: z.uuid().describe('Id da movimentação no livro'), contaId: z.uuid() })
  .strict();

/** POST /transferencias. */
export const TransferenciaSchema = z
  .object({
    parId: z.uuid().describe('O que liga as duas linhas no livro; não serve de id para estornar'),
    saida: PernaSchema.describe('Na conta de origem'),
    entrada: PernaSchema.describe('Na conta de destino'),
    valor: DinheiroRespostaSchema.describe('O mesmo nas duas contas'),
    dataEfetiva: z.iso.date(),
    descricao: z.string(),
    acoesPermitidas: AcoesSchema.describe(
      'estornar = POST /movimentacoes/{id}/estornar com o id de saida ou o de entrada: desfaz as duas. ' +
        'Exige também baixas.estornar e titulos.ver. Só ofereça o que vier aqui',
    ),
  })
  .strict() satisfies z.ZodType<TransferenciaDto>;

/** POST /movimentacoes. */
export const AvulsaSchema = z
  .object({
    id: z.uuid().describe('Id da movimentação no livro: guarde-o para estornar'),
    parId: z.null().describe('Sempre null: só a transferência tem par'),
    tipo: z.enum(TIPOS_DE_AVULSA),
    sentido: z.enum(SENTIDOS).describe('tarifa: saida; rendimento: entrada; ajuste_saldo: o do pedido'),
    contaId: z.uuid(),
    valor: DinheiroRespostaSchema,
    dataEfetiva: z.iso.date(),
    descricao: z.string(),
    categoriaId: z.uuid(),
    centroDeCustoId: z.uuid().nullable(),
    acoesPermitidas: AcoesSchema,
  })
  .strict() satisfies z.ZodType<AvulsaDto>;
