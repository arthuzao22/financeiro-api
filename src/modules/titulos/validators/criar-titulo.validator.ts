import { z } from 'zod';
import type { PedidoDeTituloNovo, PedidoDoParcelamento } from '../../../domain/titulos/titulo-novo.js';
import { TIPOS_DO_TITULO, type TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { Competencia } from '../../../domain/valores/competencia.js';
import {
  CompetenciaSchema,
  JustificativaSchema,
  textoDeCadastro,
  UuidSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import {
  EncargosSchema,
  ParcelamentoSchema,
  RateioSchema,
  TAMANHO_MAXIMO_DESCRICAO,
  TAMANHO_MAXIMO_DOCUMENTO_NUMERO,
  TAMANHO_MAXIMO_LINHA_DIGITAVEL,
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

interface FormaDaEntrada {
  readonly linhaDigitavel: string | null;
  readonly parcelamento: PedidoDeTituloNovo['parcelamento'];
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

/** D52 (a): título com linha digitável tem uma parcela só. */
function linhaComParcelaUnica(entrada: FormaDaEntrada, contexto: z.RefinementCtx): void {
  if (entrada.linhaDigitavel === null || quantidadeDeParcelas(entrada.parcelamento) === 1) return;
  const message = 'Título com linha digitável tem uma parcela só';
  contexto.addIssue({ code: 'custom', message, path: ['linhaDigitavel'] });
}

/** D52 (h): justificativa só acompanha a confirmação da duplicidade. */
function justificativaSoComConfirmacao(entrada: FormaDaEntrada, contexto: z.RefinementCtx): void {
  if (entrada.justificativa === undefined || entrada.confirmarDuplicidade) return;
  const message = 'Justificativa só com confirmarDuplicidade: true';
  contexto.addIssue({ code: 'custom', message, path: ['justificativa'] });
}

export class CriarTituloValidator extends ValidadorEntrada<EntradaCriarTitulo> {
  protected readonly schema = z
    .object({
      tipo: z.enum(TIPOS_DO_TITULO),
      pessoaId: UuidSchema.describe('Pessoa ativa da empresa (cliente ou fornecedor)'),
      descricao: textoDeCadastro(TAMANHO_MAXIMO_DESCRICAO),
      documentoNumero: textoDeCadastro(TAMANHO_MAXIMO_DOCUMENTO_NUMERO).nullable().default(null),
      competencia: CompetenciaSchema.describe('Mês de competência (DRE), "AAAA-MM"'),
      linhaDigitavel: z
        .string()
        .trim()
        .min(1)
        .max(TAMANHO_MAXIMO_LINHA_DIGITAVEL)
        .nullable()
        .default(null)
        .describe('Boleto (47 dígitos) ou arrecadação (48), com ou sem separadores; exige uma parcela só'),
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
