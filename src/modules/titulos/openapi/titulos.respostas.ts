import { z } from 'zod';
import { ACOES_DO_TITULO_NO_PAINEL } from '../../../domain/titulos/acoes-do-titulo.js';
import { STATUS_DA_PARCELA } from '../../../domain/titulos/parcela.maquina.js';
import { MODOS_DO_RATEIO } from '../../../domain/titulos/rateio.js';
import { STATUS_DO_TITULO } from '../../../domain/titulos/titulo.maquina.js';
import { TIPOS_DO_TITULO } from '../../../domain/titulos/titulo-novo.js';
import type {
  DetalhesDaDuplicidade,
  EncargosDaParcelaDto,
  LinhaDoRateioDto,
  ParcelaDto,
  TituloDto,
} from '../mappers/titulo.mapper.js';

// Respostas de /titulos para o contrato. O `satisfies` quebra a compilação se o mapper passar a
// devolver um campo obrigatório que o contrato não descreve.

const DinheiroRespostaSchema = z
  .string()
  .meta({ pattern: '^(0|[1-9]\\d{0,12})\\.\\d{2}$' })
  .describe('String decimal sem sinal com 2 casas (ex.: "1500.00")');

const PercentualRespostaSchema = z
  .string()
  .meta({ pattern: '^(0|[1-9]\\d{0,2})\\.\\d{4}$' })
  .describe('Percentual com 4 casas (ex.: "66.6667")');

const EncargosDaParcelaSchema = z.object({
  multa: PercentualRespostaSchema,
  jurosAoMes: PercentualRespostaSchema,
  desconto: DinheiroRespostaSchema.describe('Desconto em valor fixo da parcela ("0.00" = sem desconto)'),
  descontoAte: z.iso.date().nullable(),
}) satisfies z.ZodType<EncargosDaParcelaDto>;

const ParcelaSchema = z.object({
  id: z.uuid(),
  numero: z.number().int().describe('1 a N pela ordem do vencimento'),
  valor: DinheiroRespostaSchema,
  valorBaixado: DinheiroRespostaSchema.describe('Principal baixado'),
  saldo: DinheiroRespostaSchema.describe('valor − valorBaixado; "0.00" na cancelada'),
  vencimento: z.iso.date(),
  vencida: z.boolean().describe('Aberta ou parcial com vencimento antes de hoje (fuso da empresa)'),
  dataProgramada: z.iso.date().nullable(),
  contaPrevistaId: z.uuid().nullable(),
  status: z.enum(STATUS_DA_PARCELA),
  encargos: EncargosDaParcelaSchema,
  versao: z.number().int(),
}) satisfies z.ZodType<ParcelaDto>;

const LinhaDoRateioSchema = z.object({
  categoriaId: z.uuid(),
  centroDeCustoId: z.uuid().nullable(),
  valor: DinheiroRespostaSchema,
  percentual: PercentualRespostaSchema.nullable().describe('Nulo no rateio por valor'),
}) satisfies z.ZodType<LinhaDoRateioDto>;

export const TituloSchema = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DO_TITULO),
  status: z.enum(STATUS_DO_TITULO),
  pessoa: z.object({ id: z.uuid(), nome: z.string() }),
  descricao: z.string(),
  documentoNumero: z.string().nullable(),
  linhaDigitavel: z.string().nullable().describe('Só dígitos (47 bancário, 48 arrecadação)'),
  competencia: z.string().meta({ pattern: '^\\d{4}-(0[1-9]|1[0-2])$' }).describe('"AAAA-MM"'),
  valorTotal: DinheiroRespostaSchema,
  valorBaixado: DinheiroRespostaSchema,
  saldo: DinheiroRespostaSchema,
  parcelas: z.array(ParcelaSchema).describe('Canceladas inclusive, por número'),
  rateio: z.object({ modo: z.enum(MODOS_DO_RATEIO), linhas: z.array(LinhaDoRateioSchema) }),
  aprovadoEm: z.iso.datetime().nullable(),
  canceladoMotivo: z.string().nullable(),
  criadoPor: z.uuid(),
  criadoEm: z.iso.datetime(),
  versao: z.number().int(),
  acoesPermitidas: z
    .array(z.enum(ACOES_DO_TITULO_NO_PAINEL))
    .describe(
      'editar (titulos.editar, sem baixa), reenviar (rejeitado) e cancelar (titulos.cancelar, sem baixa)',
    ),
}) satisfies z.ZodType<TituloDto>;

/** `detalhes` do 422 `possivel_duplicidade` (documentado na descrição da rota). */
export const DetalhesDaDuplicidadeSchema = z.object({
  existentes: z.array(
    z.object({
      tituloId: z.uuid(),
      parcelaId: z.uuid(),
      numero: z.number().int(),
      valor: DinheiroRespostaSchema,
      vencimento: z.iso.date(),
      statusDoTitulo: z.enum(STATUS_DO_TITULO),
      criadoEm: z.iso.datetime(),
      descricao: z.string().optional(),
      documentoNumero: z.string().nullable().optional(),
    }),
  ),
  haMais: z.boolean(),
}) satisfies z.ZodType<DetalhesDaDuplicidade>;
