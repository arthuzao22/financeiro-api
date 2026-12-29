import { z } from 'zod';
import type { ModeloDeMapeamento } from '../../../domain/extratos/csv/modelo-generico.js';
import { ACOES_DO_MAPEAMENTO_CSV, type MapeamentoCsvDto } from '../mappers/mapeamento-csv.mapper.js';
import { ConfigDoMapeamentoSchema } from '../validators/config-do-mapeamento.js';

export const MapeamentoCsvSchema = z
  .object({
    id: z.uuid(),
    contaId: z.uuid().nullable().describe('null: serve a qualquer conta da empresa'),
    nome: z.string(),
    config: ConfigDoMapeamentoSchema,
    ativo: z.boolean(),
    versao: z.number().int().describe('Enviada de volta no PATCH (trava otimista)'),
    acoesPermitidas: z
      .array(z.enum(ACOES_DO_MAPEAMENTO_CSV))
      .describe('Pela situação; as três são o PATCH, e desativar e ativar mandam ativo'),
  })
  .strict() satisfies z.ZodType<MapeamentoCsvDto>;

/** GET /mapeamentos-csv/generico. */
export const ModeloGenericoSchema = z
  .object({ nome: z.string().describe('Sugestão'), config: ConfigDoMapeamentoSchema })
  .strict() satisfies z.ZodType<ModeloDeMapeamento>;
