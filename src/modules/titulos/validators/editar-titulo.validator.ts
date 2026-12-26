import { z } from 'zod';
import type { PedidoDeEdicao } from '../../../domain/titulos/edicao-do-titulo.js';
import {
  CompetenciaSchema,
  JustificativaSchema,
  UuidSchema,
  VersaoSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import {
  DESCRICAO_DA_LINHA,
  DescricaoSchema,
  DocumentoNumeroSchema,
  EncargosSchema,
  LinhaDigitavelSchema,
  linhaComParcelaUnica,
  ParcelamentoDaEdicaoSchema,
  RateioSchema,
} from './campos-do-titulo.js';

/**
 * `PATCH /titulos/:id` (D54 a): ausente não muda; `versao` obrigatória. `tipo`, status, valorTotal
 * e aprovação nunca mudam aqui (`.strict()` recusa `tipo` com 400).
 */
export interface EntradaEditarTitulo extends PedidoDeEdicao {
  readonly versao: number;
  readonly confirmarDuplicidade: boolean;
  /**
   * Aparada; exigida (≥ 10, 422 no service) com `confirmarDuplicidade`, ao mudar campo sensível de título
   * aprovado e ao criar ou aumentar o desconto ou reduzir o valor de título a receber (RN-17, D94, D96).
   * Sozinha não confirma duplicidade.
   */
  readonly justificativa?: string | undefined;
}

/** Os que não são campo do título: sozinhos não editam nada. */
const SEM_EDICAO: ReadonlySet<string> = new Set(['versao', 'confirmarDuplicidade', 'justificativa']);

/** D54 (a): ao menos um campo editável além de versao, confirmarDuplicidade e justificativa. */
function algumCampo(entrada: Readonly<Record<string, unknown>>, contexto: z.RefinementCtx): void {
  const campos = Object.entries(entrada).filter(
    ([chave, valor]) => !SEM_EDICAO.has(chave) && valor !== undefined,
  );
  if (campos.length > 0) return;
  contexto.addIssue({ code: 'custom', message: 'Envie ao menos um campo para alterar', path: [] });
}

/** D54 (c): o mesmo id duas vezes no corpo → 400 no caminho da repetida. */
function idsSemRepetir(entrada: PedidoDeEdicao, contexto: z.RefinementCtx): void {
  const vistos = new Set<string>();
  const parcelas = entrada.parcelamento?.modo === 'manual' ? entrada.parcelamento.parcelas : [];
  parcelas.forEach((parcela, indice) => {
    if (parcela.id === undefined) return;
    if (vistos.has(parcela.id)) {
      const path = ['parcelamento', 'parcelas', indice, 'id'];
      contexto.addIssue({ code: 'custom', message: 'Parcela repetida no corpo', path });
    }
    vistos.add(parcela.id);
  });
}

export class EditarTituloValidator extends ValidadorEntrada<EntradaEditarTitulo> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida do título (409 estado_alterado se mudou)'),
      pessoaId: UuidSchema.optional().describe('Nova pessoa: precisa ser ativa da empresa'),
      descricao: DescricaoSchema.optional(),
      documentoNumero: DocumentoNumeroSchema.nullable().optional().describe('null tira'),
      competencia: CompetenciaSchema.optional().describe('Mês de competência (DRE), "AAAA-MM"'),
      linhaDigitavel: LinhaDigitavelSchema.nullable().optional().describe(`${DESCRICAO_DA_LINHA}; null tira`),
      contaPrevistaId: UuidSchema.nullable()
        .optional()
        .describe('Vai para todas as parcelas não canceladas (null tira); envie só quando mudar'),
      parcelamento: ParcelamentoDaEdicaoSchema.optional(),
      rateio: RateioSchema.optional().describe('Substitui o rateio inteiro'),
      encargos: EncargosSchema.nullable().optional().describe('null zera em todas as parcelas'),
      confirmarDuplicidade: z
        .boolean()
        .default(false)
        .describe('Segue apesar da possível duplicidade (RN-07b); exige titulos.confirmar_duplicidade'),
      justificativa: JustificativaSchema.describe(
        'Obrigatória (10 a 500) com confirmarDuplicidade, ao mudar campo sensível de título aprovado e ao ' +
          'criar ou aumentar o desconto ou reduzir o valor de título a receber (RN-17)',
      ),
    })
    .strict()
    .superRefine(algumCampo)
    .superRefine(linhaComParcelaUnica)
    .superRefine(idsSemRepetir)
    .meta({ minProperties: 2 });
}
