import { z } from 'zod';
import type { PedidoDeTituloNovo } from '../../../domain/titulos/titulo-novo.js';
import { TIPOS_DO_TITULO, type TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { Competencia } from '../../../domain/valores/competencia.js';
import {
  CompetenciaSchema,
  JustificativaSchema,
  UuidSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import {
  DESCRICAO_DA_LINHA,
  DescricaoSchema,
  DocumentoNumeroSchema,
  EncargosSchema,
  justificativaSoComConfirmacao,
  LinhaDigitavelSchema,
  linhaComParcelaUnica,
  ParcelamentoSchema,
  RateioSchema,
} from './campos-do-titulo.js';

/** `POST /titulos` (D52): parcelas e rateio pelo modo; encargos iguais em todas as parcelas. */
export interface EntradaCriarTitulo extends PedidoDeTituloNovo {
  readonly tipo: TipoDoTitulo;
  readonly pessoaId: string;
  readonly descricao: string;
  readonly documentoNumero: string | null;
  readonly competencia: Competencia;
  /** Como veio (com ou sem separadores); a leitura e os DVs são do domínio (422). */
  readonly linhaDigitavel: string | null;
  readonly contaPrevistaId: string | null;
  readonly confirmarDuplicidade: boolean;
  /** Aparada; exigida (≥ 10) só com `confirmarDuplicidade` (422 no service). */
  readonly justificativa?: string | undefined;
}

export class CriarTituloValidator extends ValidadorEntrada<EntradaCriarTitulo> {
  protected readonly schema = z
    .object({
      tipo: z.enum(TIPOS_DO_TITULO),
      pessoaId: UuidSchema.describe('Pessoa ativa da empresa (cliente ou fornecedor)'),
      descricao: DescricaoSchema,
      documentoNumero: DocumentoNumeroSchema.nullable().default(null),
      competencia: CompetenciaSchema.describe('Mês de competência (DRE), "AAAA-MM"'),
      linhaDigitavel: LinhaDigitavelSchema.nullable().default(null).describe(DESCRICAO_DA_LINHA),
      contaPrevistaId: UuidSchema.nullable()
        .default(null)
        .describe('Conta financeira ativa prevista para a baixa, copiada para cada parcela'),
      parcelamento: ParcelamentoSchema,
      rateio: RateioSchema,
      encargos: EncargosSchema.nullable().default(null),
      confirmarDuplicidade: z
        .boolean()
        .default(false)
        .describe('Segue apesar da possível duplicidade (RN-07b); exige titulos.confirmar_duplicidade'),
      justificativa: JustificativaSchema.describe('Obrigatória (10 a 500) com confirmarDuplicidade'),
    })
    .strict()
    .superRefine(linhaComParcelaUnica)
    .superRefine(justificativaSoComConfirmacao);
}
