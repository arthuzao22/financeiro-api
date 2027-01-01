import { z } from 'zod';
import { ACOES_DA_MOVIMENTACAO_NO_PAINEL } from '../../../domain/baixas/acoes-da-movimentacao.js';
import {
  ORIGENS_DA_MOVIMENTACAO,
  SENTIDOS,
  TIPOS_DE_MOVIMENTACAO,
} from '../../../domain/baixas/movimentacao.js';
import { SITUACOES_NA_CONCILIACAO } from '../../../domain/conciliacao/situacao-da-movimentacao.js';
import { TIPOS_DE_CONTA_FINANCEIRA } from '../../../domain/contas-financeiras/tipo-de-conta-financeira.js';
import type { ExtratoDto } from '../mappers/extrato.mapper.js';
import type { MovimentacaoDto } from '../mappers/movimentacao.mapper.js';
import type { SaldosDto } from '../mappers/saldos.mapper.js';

/** Sem teto de dígitos: a soma de muitas linhas pode não caber numa coluna de dinheiro. */
const DinheiroRespostaSchema = z
  .string()
  .meta({ pattern: '^(0|[1-9]\\d*)\\.\\d{2}$' })
  .describe('String decimal sem sinal com 2 casas (ex.: "1500.00")');

const SaldoRespostaSchema = z
  .string()
  .meta({ pattern: '^-?(0|[1-9]\\d*)\\.\\d{2}$' })
  .describe('String decimal com sinal e 2 casas (ex.: "-1500.00"); nunca "-0.00"');

const NomeadoSchema = z.object({ id: z.uuid(), nome: z.string() }).strict();

const TituloDaMovimentacaoSchema = z
  .object({ id: z.uuid(), descricao: z.string(), documentoNumero: z.string().nullable() })
  .strict();

/** Uma linha de GET /movimentacoes. */
export const MovimentacaoSchema = z
  .object({
    id: z.uuid().describe('Id no livro: é o de POST /movimentacoes/{id}/estornar'),
    conta: NomeadoSchema,
    dataEfetiva: z.iso.date().describe('O dia em que o dinheiro andou na conta'),
    lancadaEm: z.iso
      .datetime()
      .describe('Quando foi gravada. Bem depois da dataEfetiva = lançamento em data passada'),
    tipo: z.enum(TIPOS_DE_MOVIMENTACAO).describe('pagamento e recebimento são as baixas de títulos'),
    sentido: z.enum(SENTIDOS),
    valor: DinheiroRespostaSchema.describe('Sempre positivo: o lado vem do sentido'),
    descricao: z.string(),
    origem: z.enum(ORIGENS_DA_MOVIMENTACAO),
    estornada: z.boolean().describe('Já foi desfeita por outra linha (estornoId); as duas aparecem'),
    estornoId: z.uuid().nullable().describe('A linha que desfez esta'),
    estornoDeId: z.uuid().nullable().describe('Só no estorno: a linha que ele desfaz'),
    parId: z.uuid().nullable().describe('O mesmo nas duas linhas de uma transferência ou do estorno dela'),
    outraConta: NomeadoSchema.nullable().describe(
      'Só na transferência e no estorno dela: para onde foi (saida) ou de onde veio (entrada)',
    ),
    pessoa: NomeadoSchema.nullable().describe(
      'Só na baixa e no estorno dela: a pessoa da época da baixa, mesmo que o título tenha mudado de ' +
        'pessoa depois do estorno; o nome é o do cadastro atual. Os outros dados, em /pessoas',
    ),
    titulos: z
      .array(TituloDaMovimentacaoSchema)
      .describe('Os que a baixa pagou, cada um uma vez; no estorno, os da original; vazio no resto'),
    categoria: NomeadoSchema.nullable().describe(
      'Só em tarifa, rendimento, ajuste_saldo e no estorno deles; a da baixa está no rateio do título',
    ),
    conciliacaoId: z
      .uuid()
      .nullable()
      .describe(
        'A conciliação ativa desta movimentação; null se não está conciliada ou se a conciliação foi desfeita. ' +
          'Na transferência, cada linha tem a sua',
      ),
    situacaoConciliacao: z
      .enum(SITUACOES_NA_CONCILIACAO)
      .describe(
        'conciliada: está numa conciliação ativa. pendente: espera a linha dela no extrato, porque a data está no ' +
          'período importado da conta ou, em qualquer data, porque foi criada a partir de uma linha. sem_extrato: ' +
          'a conta não tem extrato importado nessa data. nao_precisa: conta caixa, ajuste de saldo que não nasceu ' +
          'do extrato, ou original e estorno livres, que se anulam. Muda sem ninguém tocar na movimentação: importar ou desfazer uma importação ' +
          'muda o período do extrato da conta',
      ),
    acoesPermitidas: z
      .array(z.enum(ACOES_DA_MOVIMENTACAO_NO_PAINEL))
      .describe(
        'estornar = POST /movimentacoes/{id}/estornar; na transferência, desfaz as duas linhas. Vazia na ' +
          'estornada, no estorno, sem permissão e na conciliada (desfaça a conciliação antes); na ' +
          'transferência, basta uma das duas linhas conciliada para sair das duas. Conta inativa não a tira: ' +
          'o POST responde 422 conta_inativa',
      ),
  })
  .strict() satisfies z.ZodType<MovimentacaoDto>;

const DiaDoExtratoSchema = z
  .object({
    data: z.iso.date(),
    entradas: DinheiroRespostaSchema,
    saidas: DinheiroRespostaSchema,
    quantidade: z.number().int().describe('Linhas do dia. Diferente do que a lista trouxe: recarregue'),
    saldo: SaldoRespostaSchema.describe('No fim do dia'),
  })
  .strict();

/** GET /contas/:id/extrato. */
export const ExtratoSchema = z
  .object({
    conta: z
      .object({
        id: z.uuid(),
        nome: z.string(),
        tipo: z.enum(TIPOS_DE_CONTA_FINANCEIRA),
        ativo: z.boolean(),
        dataSaldoInicial: z.iso.date().describe('Dia de corte: antes dele a conta não tem saldo'),
      })
      .strict(),
    inicio: z.iso.date().describe('O usado: o pedido ou, se ele é antes do corte, a dataSaldoInicial'),
    fim: z.iso.date(),
    saldoAnterior: SaldoRespostaSchema.describe('Na abertura do inicio, antes de qualquer linha dele'),
    entradas: DinheiroRespostaSchema.describe('Soma do período, com os estornos de saídas'),
    saidas: DinheiroRespostaSchema.describe('Soma do período, com os estornos de entradas'),
    saldoFinal: SaldoRespostaSchema.describe('saldoAnterior + entradas - saidas: o do fim do período'),
    dias: z
      .array(DiaDoExtratoSchema)
      .describe('Só os dias com movimento, em ordem crescente; no que falta, vale o saldo do anterior'),
  })
  .strict() satisfies z.ZodType<ExtratoDto>;

/** GET /contas/saldos. */
export const SaldosSchema = z
  .object({
    contas: z
      .array(
        z
          .object({
            id: z.uuid(),
            nome: z.string(),
            tipo: z.enum(TIPOS_DE_CONTA_FINANCEIRA),
            ativo: z.boolean(),
            saldoAtual: SaldoRespostaSchema,
          })
          .strict(),
      )
      .describe('Ativas e inativas, por nome'),
    total: SaldoRespostaSchema.describe('Soma de todas as contas da lista, inativas e aplicações inclusive'),
  })
  .strict() satisfies z.ZodType<SaldosDto>;
