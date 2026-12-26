import { z } from 'zod';
import type { TipoDeAvulsa } from '../../../domain/baixas/avulsa.js';
import { SENTIDOS, type Sentido } from '../../../domain/baixas/movimentacao.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { JustificativaSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import {
  DataDoLancamentoSchema,
  DescricaoDoLancamentoSchema,
  ValorDoLancamentoSchema,
} from './campos-do-lancamento.js';

interface CamposComuns {
  readonly contaId: string;
  readonly valor: Dinheiro;
  readonly dataEfetiva: DataDeNegocio;
  readonly descricao: string;
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
}

export interface EntradaDoAjuste extends CamposComuns {
  readonly tipo: 'ajuste_saldo';
  readonly sentido: Sentido;
  /** Aparada; ausente, vazia ou curta → 422 `justificativa_obrigatoria` (RN-17, no service). */
  readonly justificativa?: string | undefined;
}

interface EntradaDeSentidoFixo extends CamposComuns {
  readonly tipo: Exclude<TipoDeAvulsa, 'ajuste_saldo'>;
}

/** `POST /movimentacoes` (S6.8d, D84 c, e, i). */
export type EntradaLancarAvulsa = EntradaDeSentidoFixo | EntradaDoAjuste;

const COMUNS = {
  contaId: UuidSchema.describe('Conta ativa da empresa'),
  dataEfetiva: DataDoLancamentoSchema.describe(
    'Quando o dinheiro andou, "AAAA-MM-DD": hoje ou passado no fuso da empresa. A DRE usa esta data',
  ),
  descricao: DescricaoDoLancamentoSchema.describe('Texto no livro; inclua o favorecido, que não tem campo'),
  centroDeCustoId: UuidSchema.nullable().default(null).describe('Centro de custo ativo da empresa'),
};

const FINANCEIRA = UuidSchema.describe('Categoria da empresa, ativa, analítica e de natureza financeira');

const TarifaSchema = z
  .object({
    tipo: z.literal('tarifa'),
    ...COMUNS,
    valor: ValorDoLancamentoSchema.describe('O que o banco debitou. Maior que zero'),
    categoriaId: FINANCEIRA,
  })
  .strict()
  .describe('Sai da conta');

const RendimentoSchema = z
  .object({
    tipo: z.literal('rendimento'),
    ...COMUNS,
    valor: ValorDoLancamentoSchema.describe('O que o banco creditou, sem calcular IR. Maior que zero'),
    categoriaId: FINANCEIRA,
  })
  .strict()
  .describe('Entra na conta');

const AjusteSchema = z
  .object({
    tipo: z.literal('ajuste_saldo'),
    ...COMUNS,
    valor: ValorDoLancamentoSchema.describe('A diferença a corrigir, nunca o saldo novo. Maior que zero'),
    categoriaId: UuidSchema.describe('Categoria da empresa, ativa, analítica e de natureza patrimonial'),
    sentido: z.enum(SENTIDOS).describe('entrada aumenta o saldo da conta; saida diminui'),
    justificativa: JustificativaSchema.describe('Obrigatória, de 10 a 500 caracteres (RN-17)'),
  })
  .strict()
  .describe('Corrige o saldo pela diferença; fora da DRE');

export class LancarAvulsaValidator extends ValidadorEntrada<EntradaLancarAvulsa> {
  protected readonly schema = z.discriminatedUnion('tipo', [TarifaSchema, RendimentoSchema, AjusteSchema]);
}
