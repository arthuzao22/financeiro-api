import { z } from 'zod';
import { COMPETENCIAS_DA_RECORRENCIA } from '../../../domain/recorrencias/competencia-da-recorrencia.js';
import { FREQUENCIAS, UNIDADES_DA_RECORRENCIA } from '../../../domain/recorrencias/montador-de-frequencia.js';
import { STATUS_DA_RECORRENCIA } from '../../../domain/recorrencias/recorrencia.maquina.js';
import { STATUS_DO_TITULO, TIPOS_DO_TITULO } from '../../../domain/titulos/titulo.maquina.js';
import type {
  EncargosDaRecorrenciaDto,
  LinhaDoRateioDaRecorrenciaDto,
  RecorrenciaDto,
  ResumoDaRecorrenciaDto,
  TituloGeradoDto,
  ValorAlteradoDto,
  ValorDaRecorrenciaDto,
} from '../mappers/recorrencia.mapper.js';

// Respostas de /recorrencias para o contrato. O `satisfies` quebra a compilação se o mapper passar a
// devolver um campo obrigatório que o contrato não descreve.

const DinheiroRespostaSchema = z
  .string()
  .meta({ pattern: '^(0|[1-9]\\d{0,12})\\.\\d{2}$' })
  .describe('String decimal sem sinal com 2 casas (ex.: "1500.00")');

const PercentualRespostaSchema = z
  .string()
  .meta({ pattern: '^(0|[1-9]\\d{0,2})\\.\\d{4}$' })
  .describe('Percentual com 4 casas (ex.: "66.6667")');

const EncargosDaRecorrenciaSchema = z.object({
  multa: PercentualRespostaSchema,
  jurosAoMes: PercentualRespostaSchema,
  desconto: DinheiroRespostaSchema.describe('Desconto em valor fixo ("0.00" = sem desconto)'),
  descontoDias: z.number().int().nullable().describe('Dias antes do vencimento em que o desconto acaba'),
}) satisfies z.ZodType<EncargosDaRecorrenciaDto>;

const LinhaDoRateioSchema = z.object({
  categoriaId: z.uuid(),
  centroDeCustoId: z.uuid().nullable(),
  percentual: PercentualRespostaSchema,
}) satisfies z.ZodType<LinhaDoRateioDaRecorrenciaDto>;

const ValorDaRecorrenciaSchema = z.object({
  id: z.uuid(),
  valor: DinheiroRespostaSchema,
  vigenteDesde: z.iso.date().describe('Vale para os vencimentos desta data até o valor seguinte'),
}) satisfies z.ZodType<ValorDaRecorrenciaDto>;

export const ResumoDaRecorrenciaSchema = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DO_TITULO),
  status: z.enum(STATUS_DA_RECORRENCIA),
  pessoa: z.object({ id: z.uuid(), nome: z.string() }),
  descricao: z.string(),
  contaPrevistaId: z.uuid().nullable(),
  competencia: z
    .enum(COMPETENCIAS_DA_RECORRENCIA)
    .describe('O mês da DRE de cada título: o do vencimento ou o anterior'),
  encargos: EncargosDaRecorrenciaSchema.nullable().describe('null = sem multa, juros nem desconto'),
  frequencia: z.enum(FREQUENCIAS),
  intervalo: z
    .object({ unidade: z.enum(UNIDADES_DA_RECORRENCIA), quantidade: z.number().int() })
    .nullable()
    .describe('Só na personalizada'),
  diaDeReferencia: z.number().int().nullable().describe('null = o dia do início'),
  inicio: z.iso.date().describe('O 1º vencimento'),
  fim: z.iso.date().nullable().describe('Último vencimento possível, inclusive'),
  ocorrenciasMax: z.number().int().nullable(),
  ocorrenciasGeradas: z.number().int().describe('Títulos já gerados, mesmo os cancelados depois'),
  antecedenciaDias: z.number().int(),
  proximaData: z.iso.date().nullable().describe('Vencimento do próximo título; null se não há mais'),
  gerarEm: z.iso
    .date()
    .nullable()
    .describe(
      'proximaData menos antecedenciaDias; antes de hoje = sai na próxima rodada. null se não está ativa. ' +
        'Com bloqueio, o título espera a pendência',
    ),
  valorAtual: DinheiroRespostaSchema.describe('O do próximo título; sem próxima data, o último valor'),
  bloqueio: z
    .object({ codigo: z.string(), desde: z.iso.datetime() })
    .nullable()
    .describe('Por que o título da próxima data não foi gerado, e desde quando'),
  criadaEm: z.iso.datetime(),
  versao: z.number().int(),
}) satisfies z.ZodType<ResumoDaRecorrenciaDto>;

export const RecorrenciaSchema = ResumoDaRecorrenciaSchema.extend({
  rateio: z.array(LinhaDoRateioSchema).describe('Na ordem enviada'),
  valores: z.array(ValorDaRecorrenciaSchema).describe('O histórico, por vigência'),
}) satisfies z.ZodType<RecorrenciaDto>;

const TituloGeradoSchema = z.object({
  id: z.uuid(),
  vencimento: z.iso
    .date()
    .describe('A data da recorrência que o gerou; o título pode ter sido editado depois'),
  valor: DinheiroRespostaSchema.describe('O valor total do título, que não muda com a recorrência'),
  status: z.enum(STATUS_DO_TITULO),
}) satisfies z.ZodType<TituloGeradoDto>;

export const ValorAlteradoSchema = z.object({
  recorrencia: RecorrenciaSchema,
  titulosGerados: z
    .array(TituloGeradoSchema)
    .describe('Até 100 títulos não cancelados que já saíram no período do valor novo, por data'),
  haMais: z.boolean().describe('Há mais de 100'),
}) satisfies z.ZodType<ValorAlteradoDto>;
