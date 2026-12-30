import { z } from 'zod';
import type { TipoDeAvulsa } from '../../../domain/baixas/avulsa.js';
import { JustificativaSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { DescricaoDoLancamentoSchema } from '../../avulsas/validators/campos-do-lancamento.js';

interface CamposComuns {
  readonly descricao: string;
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
}

interface AjustePelaLinha extends CamposComuns {
  readonly tipo: 'ajuste_saldo';
  /** Aparada; ausente, vazia ou curta → 422 `justificativa_obrigatoria` (RN-17, no service). */
  readonly justificativa?: string | undefined;
}

interface DeSentidoFixo extends CamposComuns {
  readonly tipo: Exclude<TipoDeAvulsa, 'ajuste_saldo'>;
}

/** `POST /extratos/:linhaId/criar-movimentacao` (S7.7b). Conta, data, valor e sentido são os da linha. */
export type EntradaCriarPelaLinha = DeSentidoFixo | AjustePelaLinha;

const COMUNS = {
  descricao: DescricaoDoLancamentoSchema.describe(
    'Texto no livro. Sugira o da linha, que pode ser vazio ou longo',
  ),
  centroDeCustoId: UuidSchema.nullable().default(null).describe('Centro de custo ativo da empresa'),
};

const FINANCEIRA = UuidSchema.describe('Categoria da empresa, ativa, analítica e de natureza financeira');

const TarifaSchema = z
  .object({ tipo: z.literal('tarifa'), ...COMUNS, categoriaId: FINANCEIRA })
  .strict()
  .describe('Só em linha de saída (valor negativo). Não passa por aprovação');

const RendimentoSchema = z
  .object({ tipo: z.literal('rendimento'), ...COMUNS, categoriaId: FINANCEIRA })
  .strict()
  .describe('Só em linha de entrada (valor positivo)');

const AjusteSchema = z
  .object({
    tipo: z.literal('ajuste_saldo'),
    ...COMUNS,
    categoriaId: UuidSchema.describe('Categoria da empresa, ativa, analítica e de natureza patrimonial'),
    justificativa: JustificativaSchema.describe('Obrigatória, de 10 a 500 caracteres (RN-17)'),
  })
  .strict()
  .describe('Em linha de entrada ou de saída; fora da DRE. O de saída segue a regra de aprovação');

export class CriarPelaLinhaValidator extends ValidadorEntrada<EntradaCriarPelaLinha> {
  protected readonly schema = z.discriminatedUnion('tipo', [TarifaSchema, RendimentoSchema, AjusteSchema]);
}
