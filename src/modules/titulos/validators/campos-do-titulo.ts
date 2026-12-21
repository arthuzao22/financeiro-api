import { z } from 'zod';
import { UNIDADES_DO_INTERVALO } from '../../../domain/titulos/intervalo-do-parcelamento.js';
import { MAXIMO_DE_PARCELAS } from '../../../domain/titulos/parcelamento.js';
import { MAXIMO_DE_LINHAS_DO_RATEIO } from '../../../domain/titulos/rateio.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { PedidoDoParcelamento } from '../../../domain/titulos/montadores-do-titulo.js';
import {
  DinheiroSchema,
  PercentualSchema,
  textoDeCadastro,
  UuidSchema,
} from '../../../shared/validators/schemas-comuns.js';

/** Teto da descrição do título. */
export const TAMANHO_MAXIMO_DESCRICAO = 200;
/** Teto do número do documento (NF, fatura, contrato). */
export const TAMANHO_MAXIMO_DOCUMENTO_NUMERO = 60;
/** Teto da linha digitável como chega (com pontos e espaços); os DVs são do domínio. */
export const TAMANHO_MAXIMO_LINHA_DIGITAVEL = 64;

/** Data de negócio "AAAA-MM-DD" que sai como `DataDeNegocio` (ano de 1 a 9999). */
export const DataDeNegocioSchema = z.iso
  .date({ abort: true })
  .refine((valor) => DataDeNegocio.ehValida(valor), 'Data fora da faixa')
  .transform((valor) => DataDeNegocio.deTexto(valor));

export const DescricaoSchema = textoDeCadastro(TAMANHO_MAXIMO_DESCRICAO);

export const DocumentoNumeroSchema = textoDeCadastro(TAMANHO_MAXIMO_DOCUMENTO_NUMERO);

export const LinhaDigitavelSchema = z.string().trim().min(1).max(TAMANHO_MAXIMO_LINHA_DIGITAVEL);

/** Os formatos aceitos (D50 d, D59 a): o código de barras de 44 vira a linha de 47 ou 48. */
export const FORMATOS_DA_LINHA =
  'Boleto (47 dígitos), arrecadação (48) ou o código de barras (44, gravado como a linha), com ou sem ' +
  'separadores';

export const DESCRICAO_DA_LINHA = `${FORMATOS_DA_LINHA}; exige uma parcela só`;

const PartesIguaisSchema = z
  .object({
    modo: z.literal('partes_iguais'),
    valorTotal: DinheiroSchema.describe('Total do título; a última parcela leva o resto da divisão'),
    quantidade: z.number().int().min(1).max(MAXIMO_DE_PARCELAS),
    primeiroVencimento: DataDeNegocioSchema,
    intervalo: z
      .object({
        unidade: z.enum(UNIDADES_DO_INTERVALO),
        quantidade: z
          .number()
          .int()
          .min(1)
          .describe('dias: 1 a 365; meses: 1 a 12 (422 parcelamento_invalido)'),
      })
      .strict(),
  })
  .strict()
  .describe('A API divide o total em partes iguais (D21)');

const ParcelaManualSchema = z.object({ valor: DinheiroSchema, vencimento: DataDeNegocioSchema }).strict();

const ManualSchema = z
  .object({
    modo: z.literal('manual'),
    parcelas: z.array(ParcelaManualSchema).min(1).max(MAXIMO_DE_PARCELAS),
  })
  .strict()
  .describe('Parcelas informadas uma a uma; numeradas pela ordem do vencimento (empate: ordem do corpo)');

export const ParcelamentoSchema = z.discriminatedUnion('modo', [PartesIguaisSchema, ManualSchema]);

/** Na edição (D54 c) a parcela manual pode trazer o `id` da parcela que altera. */
const ParcelaManualDaEdicaoSchema = ParcelaManualSchema.extend({
  id: UuidSchema.optional().describe('Parcela não cancelada deste título que esta altera; sem id = nova'),
});

const ManualDaEdicaoSchema = z
  .object({
    modo: z.literal('manual'),
    parcelas: z.array(ParcelaManualDaEdicaoSchema).min(1).max(MAXIMO_DE_PARCELAS),
  })
  .strict()
  .describe(
    'A lista completa das parcelas não canceladas: com id altera a parcela, sem id entra nova, a ativa ' +
      'que não vier é cancelada. O painel reenvia os ids (sem id = cancela e insere). Renumeradas pelo ' +
      'vencimento (empate: ordem do corpo)',
  );

export const ParcelamentoDaEdicaoSchema = z.discriminatedUnion('modo', [
  PartesIguaisSchema,
  ManualDaEdicaoSchema,
]);

const DestinoSchema = {
  categoriaId: UuidSchema.describe('Categoria analítica e ativa da empresa'),
  centroDeCustoId: UuidSchema.nullable().default(null).describe('Centro de custo ativo da empresa'),
};

const RateioPercentualSchema = z
  .object({
    modo: z.literal('percentual'),
    linhas: z
      .array(z.object({ ...DestinoSchema, percentual: PercentualSchema }).strict())
      .min(1)
      .max(MAXIMO_DE_LINHAS_DO_RATEIO),
  })
  .strict()
  .describe('Percentuais que somam 100; a última linha leva o resto em centavos');

const RateioPorValorSchema = z
  .object({
    modo: z.literal('valor'),
    linhas: z
      .array(z.object({ ...DestinoSchema, valor: DinheiroSchema }).strict())
      .min(1)
      .max(MAXIMO_DE_LINHAS_DO_RATEIO),
  })
  .strict()
  .describe('Valores que somam o total do título');

export const RateioSchema = z.discriminatedUnion('modo', [RateioPercentualSchema, RateioPorValorSchema]);

export const EncargosSchema = z
  .object({
    multa: PercentualSchema.describe('Multa % (0 a 100), uma vez, sobre o principal pago em atraso'),
    jurosAoMes: PercentualSchema.describe('Juros simples % ao mês (0 a 100), pró-rata por dia'),
    desconto: DinheiroSchema.optional().describe(
      'Desconto em valor fixo por parcela (o mesmo em todas); precisa ser menor que cada parcela',
    ),
    descontoAte: DataDeNegocioSchema.optional().describe(
      'Último dia do desconto (inclusivo); obrigatório com desconto e até o vencimento de cada parcela',
    ),
  })
  .strict()
  .describe('Iguais para todas as parcelas');

/** O que os refinamentos do corpo do título olham (criação e edição). */
export interface FormaDoCorpo {
  readonly linhaDigitavel?: string | null | undefined;
  readonly parcelamento?: PedidoDoParcelamento | undefined;
  readonly confirmarDuplicidade: boolean;
  readonly justificativa?: string | undefined;
}

type ModoDoParcelamento = PedidoDoParcelamento['modo'];

/** Quantas parcelas o pedido gera, por modo (tabela no lugar do ternário). */
const QUANTIDADE_POR_MODO: {
  readonly [M in ModoDoParcelamento]: (parcelamento: PedidoDoParcelamento<M>) => number;
} = {
  partes_iguais: (parcelamento) => parcelamento.quantidade,
  manual: (parcelamento) => parcelamento.parcelas.length,
};

function quantidadeDeParcelas<M extends ModoDoParcelamento>(parcelamento: PedidoDoParcelamento<M>): number {
  const contar: (parcelamento: PedidoDoParcelamento<M>) => number = QUANTIDADE_POR_MODO[parcelamento.modo];
  return contar(parcelamento);
}

/** D52 (a): linha digitável e parcelamento no mesmo corpo → uma parcela só (400). */
export function linhaComParcelaUnica(entrada: FormaDoCorpo, contexto: z.RefinementCtx): void {
  const { linhaDigitavel, parcelamento } = entrada;
  if (linhaDigitavel === null || linhaDigitavel === undefined || parcelamento === undefined) return;
  if (quantidadeDeParcelas(parcelamento) === 1) return;
  const message = 'Título com linha digitável tem uma parcela só';
  contexto.addIssue({ code: 'custom', message, path: ['linhaDigitavel'] });
}

/** D52 (h): justificativa só acompanha a confirmação da duplicidade. */
export function justificativaSoComConfirmacao(entrada: FormaDoCorpo, contexto: z.RefinementCtx): void {
  if (entrada.justificativa === undefined || entrada.confirmarDuplicidade) return;
  const message = 'Justificativa só com confirmarDuplicidade: true';
  contexto.addIssue({ code: 'custom', message, path: ['justificativa'] });
}
