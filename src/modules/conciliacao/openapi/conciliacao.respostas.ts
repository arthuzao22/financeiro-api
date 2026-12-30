import { z } from 'zod';
import { SENTIDOS, TIPOS_DE_MOVIMENTACAO } from '../../../domain/baixas/movimentacao.js';
import {
  ACOES_DA_CONCILIACAO,
  STATUS_DA_CONCILIACAO,
} from '../../../domain/conciliacao/conciliacao.maquina.js';
import { MAXIMO_POR_LINHA } from '../../../domain/conciliacao/pesos-da-conciliacao.js';
import { TIPOS_DO_TITULO } from '../../../domain/titulos/titulo.maquina.js';
import type { ConciliacaoDto } from '../mappers/conciliacao.mapper.js';
import type { LinhaComSugestoesDto } from '../mappers/sugestao.mapper.js';

const DinheiroRespostaSchema = z
  .string()
  .meta({ pattern: '^(0|[1-9]\\d*)\\.\\d{2}$' })
  .describe('String decimal sem sinal com 2 casas (ex.: "1500.00")');

export const ComSinalRespostaSchema = z
  .string()
  .meta({ pattern: '^-?(0|[1-9]\\d*)\\.\\d{2}$' })
  .describe('Com sinal: negativo é saída (ex.: "-1500.00")');

const NomeadoSchema = z.object({ id: z.uuid(), nome: z.string() }).strict();

const LinhaSchema = z
  .object({
    id: z.uuid(),
    data: z.iso.date(),
    valor: ComSinalRespostaSchema,
    descricao: z.string().describe('Como o banco escreveu; pode ser vazia'),
  })
  .strict();

const MovimentacaoSugeridaSchema = z
  .object({
    dataEfetiva: z.iso.date(),
    tipo: z.enum(TIPOS_DE_MOVIMENTACAO),
    sentido: z.enum(SENTIDOS),
    valor: DinheiroRespostaSchema.describe('Sempre positivo: o lado vem do sentido'),
    descricao: z.string(),
    estornada: z.boolean().describe('Já foi desfeita por um estorno; nunca é alta'),
    pessoa: NomeadoSchema.nullable().describe('Só na baixa e no estorno dela'),
  })
  .strict();

const ParcelaSugeridaSchema = z
  .object({
    numero: z.number().int(),
    vencimento: z.iso.date(),
    dataProgramada: z.iso.date().nullable(),
    saldo: DinheiroRespostaSchema.describe('O principal em aberto'),
    valorNaData: DinheiroRespostaSchema.describe(
      'O saldo com multa, juros ou desconto, se pago no dia da linha. A linha tem este valor ou o saldo',
    ),
    titulo: z
      .object({
        id: z.uuid(),
        tipo: z.enum(TIPOS_DO_TITULO),
        descricao: z.string(),
        documentoNumero: z.string().nullable(),
      })
      .strict(),
    pessoa: NomeadoSchema,
  })
  .strict();

const MotivosSchema = z
  .object({
    valor: z.number().int().describe('Sempre 50: sem o mesmo valor e o mesmo lado, não é sugerida'),
    data: z.number().int().describe('30 no mesmo dia, 22 a 1 dia, 15 a 2 e 7 a 3'),
    texto: z
      .number()
      .int()
      .describe('20 com o CPF, o CNPJ ou o nome inteiro na descrição; 10 com metade do nome; senão 0'),
  })
  .strict()
  .describe('De onde vieram os pontos; somam pontos');

const SugestaoSchema = z
  .object({
    tipo: z.enum(['movimentacao', 'parcela']).describe('Diz qual dos dois campos vem preenchido'),
    id: z.uuid().describe('Da movimentação ou da parcela'),
    pontos: z.number().int(),
    confianca: z
      .enum(['alta', 'media'])
      .describe(
        'alta: destaca das outras e nenhuma outra linha pendente a disputa. Parcela, estorno e estornada ' +
          'são sempre media',
      ),
    motivos: MotivosSchema,
    movimentacao: MovimentacaoSugeridaSchema.nullable(),
    parcela: ParcelaSugeridaSchema.nullable(),
  })
  .strict();

/** Um item de GET /conciliacao/sugestoes. */
export const LinhaComSugestoesSchema = z
  .object({
    linha: LinhaSchema,
    candidatasDemais: z
      .boolean()
      .describe('Há lançamentos iguais demais para comparar: sem sugestões, a pessoa procura à mão'),
    sugestoes: z
      .array(SugestaoSchema)
      .max(MAXIMO_POR_LINHA)
      .describe('Movimentações antes das parcelas; em cada grupo, da melhor para a pior'),
  })
  .strict() satisfies z.ZodType<LinhaComSugestoesDto>;

/** POST /conciliacao, também um item do aceite das sugestões; e POST /conciliacao/:id/desfazer. */
export const ConciliacaoSchema = z
  .object({
    id: z.uuid(),
    contaId: z.uuid(),
    status: z.enum(STATUS_DA_CONCILIACAO),
    versao: z.number().int(),
    linhaIds: z.array(z.uuid()),
    movimentacaoIds: z.array(z.uuid()),
    total: ComSinalRespostaSchema.describe(
      'A soma de cada lado, com sinal: negativo é saída (ex.: "-1500.00")',
    ),
    acoesPermitidas: z
      .array(z.enum(ACOES_DA_CONCILIACAO))
      .describe('desfazer = POST /conciliacao/{id}/desfazer. Vazia na desfeita e sem permissão'),
  })
  .strict() satisfies z.ZodType<ConciliacaoDto>;
