import { z } from 'zod';
import {
  SENTIDOS,
  TIPOS_DE_MOVIMENTACAO,
  type Sentido,
  type TipoDeMovimentacao,
} from '../../../domain/baixas/movimentacao.js';
import {
  DataSchema,
  exigirInicioAteFim,
  PaginacaoSchema,
  textoDeCadastro,
  UuidSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Teto técnico do texto de busca. */
const TAMANHO_MAXIMO_BUSCA = 100;

/** Combinados com E (D85). */
export interface FiltrosDasMovimentacoes {
  readonly contaId?: string | undefined;
  readonly inicio?: string | undefined;
  readonly fim?: string | undefined;
  readonly tipo?: TipoDeMovimentacao | undefined;
  readonly sentido?: Sentido | undefined;
  readonly busca?: string | undefined;
}

/** `GET /movimentacoes`. */
export interface EntradaListarMovimentacoes extends FiltrosDasMovimentacoes {
  readonly cursor?: string | undefined;
  readonly limite: number;
}

/** Com outro erro, a data pode ainda ser o texto recebido: não compara. */
function periodo(entrada: EntradaListarMovimentacoes, contexto: z.RefinementCtx): void {
  if (contexto.issues.length === 0) exigirInicioAteFim(entrada, contexto);
}

export class ListarMovimentacoesValidator extends ValidadorEntrada<EntradaListarMovimentacoes> {
  protected readonly schema = z
    .object({
      ...PaginacaoSchema.shape,
      contaId: UuidSchema.optional().describe('Id de outra empresa ou inexistente: lista vazia, não 404'),
      inicio: DataSchema.optional().describe('dataEfetiva a partir deste dia (inclusive); vale sem o fim'),
      fim: DataSchema.optional().describe('dataEfetiva até este dia (inclusive); vale sem o inicio'),
      tipo: z
        .enum(TIPOS_DE_MOVIMENTACAO)
        .optional()
        .describe('Um só. O estorno tem tipo próprio: tipo=tarifa não traz o estorno da tarifa'),
      sentido: z.enum(SENTIDOS).optional(),
      busca: textoDeCadastro(TAMANHO_MAXIMO_BUSCA)
        .optional()
        .describe('Parte da descrição da movimentação; não procura na pessoa nem no título'),
    })
    .strict()
    .superRefine(periodo);
}
