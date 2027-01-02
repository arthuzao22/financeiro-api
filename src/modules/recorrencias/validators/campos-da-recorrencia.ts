import { z } from 'zod';
import { MAXIMO_DE_DIAS_DO_DESCONTO } from '../../../domain/recorrencias/encargos-da-recorrencia.js';
import { MAXIMO_DE_OCORRENCIAS } from '../../../domain/recorrencias/fim-da-recorrencia.js';
import { UNIDADES_DA_RECORRENCIA } from '../../../domain/recorrencias/montador-de-frequencia.js';
import { MAXIMO_DE_ANTECEDENCIA } from '../../../domain/recorrencias/recorrencia-nova.js';
import { MAXIMO_DE_LINHAS_DO_RATEIO } from '../../../domain/titulos/rateio.js';
import { MAIOR_DIA } from '../../../domain/valores/data-de-negocio.js';
import {
  DinheiroSchema,
  PercentualSchema,
  TAMANHO_MAXIMO_DESCRICAO,
  textoDeCadastro,
  UuidSchema,
} from '../../../shared/validators/schemas-comuns.js';

// Campos do corpo que a criação e a edição da recorrência dividem.

export const DescricaoSchema = textoDeCadastro(TAMANHO_MAXIMO_DESCRICAO);

const LinhaDoRateioSchema = z
  .object({
    categoriaId: UuidSchema.describe('Categoria analítica e ativa da empresa'),
    centroDeCustoId: UuidSchema.nullable().default(null).describe('Centro de custo ativo da empresa'),
    percentual: PercentualSchema,
  })
  .strict();

export const RateioSchema = z
  .array(LinhaDoRateioSchema)
  .min(1)
  .max(MAXIMO_DE_LINHAS_DO_RATEIO)
  .describe('Só em percentual, somando 100; cada linha precisa dar ao menos 1 centavo no valor');

export const EncargosSchema = z
  .object({
    multa: PercentualSchema.describe('Multa % (0 a 100), uma vez, sobre o principal pago em atraso'),
    jurosAoMes: PercentualSchema.describe('Juros simples % ao mês (0 a 100), pró-rata por dia'),
    desconto: DinheiroSchema.optional().describe('Desconto em valor fixo, menor que o valor'),
    descontoDias: z
      .number()
      .int()
      .min(0)
      .max(MAXIMO_DE_DIAS_DO_DESCONTO)
      .optional()
      .describe(
        'Dias antes do vencimento em que o desconto acaba (0 = no vencimento); só com desconto e até antecedenciaDias',
      ),
  })
  .strict()
  .describe('Copiados para cada título gerado');

export const IntervaloSchema = z
  .object({
    unidade: z.enum(UNIDADES_DA_RECORRENCIA),
    quantidade: z
      .number()
      .int()
      .min(1)
      .describe('dias: 1 a 365; semanas: 1 a 52; meses: 1 a 60 (422 recorrencia_invalida)'),
  })
  .strict()
  .describe('A cada quanto vence; obrigatório na personalizada, e só nela');

export const DiaDeReferenciaSchema = z.number().int().min(1).max(MAIOR_DIA);

export const OcorrenciasMaxSchema = z.number().int().min(1).max(MAXIMO_DE_OCORRENCIAS);

export const AntecedenciaSchema = z.number().int().min(0).max(MAXIMO_DE_ANTECEDENCIA);

export const DESCRICAO_DO_DIA =
  'Só em meses; sem ele, o dia do início. Diferente do dia do início só se ele é o fim do mês';
export const DESCRICAO_DO_FIM = 'Último vencimento possível, inclusive';
export const DESCRICAO_DAS_OCORRENCIAS = 'Quantos títulos gerar; nunca junto com fim';
export const DESCRICAO_DA_ANTECEDENCIA = 'Quantos dias antes do vencimento o título é gerado';
