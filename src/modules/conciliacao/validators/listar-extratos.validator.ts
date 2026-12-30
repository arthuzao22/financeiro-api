import { z } from 'zod';
import { SITUACOES_DA_LINHA, type SituacaoDaLinha } from '../../../domain/conciliacao/acoes-da-linha.js';
import {
  DataSchema,
  exigirInicioAteFim,
  PaginacaoSchema,
  UuidSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `GET /extratos`. */
export interface EntradaListarExtratos {
  readonly contaId: string;
  readonly situacao?: SituacaoDaLinha | undefined;
  readonly inicio?: string | undefined;
  readonly fim?: string | undefined;
  readonly cursor?: string | undefined;
  readonly limite: number;
}

/** Com outro erro, a data pode ainda ser o texto recebido: não compara. */
function periodo(entrada: EntradaListarExtratos, contexto: z.RefinementCtx): void {
  if (contexto.issues.length === 0) exigirInicioAteFim(entrada, contexto);
}

export class ListarExtratosValidator extends ValidadorEntrada<EntradaListarExtratos> {
  protected readonly schema = z
    .object({
      ...PaginacaoSchema.shape,
      contaId: UuidSchema.describe('A conta do extrato; inexistente ou de outra empresa: 404'),
      situacao: z
        .enum(SITUACOES_DA_LINHA)
        .optional()
        .describe('Uma só. Sem ela, pendentes e conciliadas; a anulada só vem com situacao=anulada'),
      inicio: DataSchema.optional().describe('Linhas a partir deste dia (inclusive); vale sem o fim'),
      fim: DataSchema.optional().describe('Linhas até este dia (inclusive); vale sem o inicio'),
    })
    .strict()
    .superRefine(periodo);
}
