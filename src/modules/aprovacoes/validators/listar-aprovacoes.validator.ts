import { z } from 'zod';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import {
  DataSchema,
  DinheiroSchema,
  PaginacaoSchema,
  UuidSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Filtros das pendentes, combinados com E. */
export interface FiltrosDasPendentes {
  readonly pessoaId?: string | undefined;
  readonly vencimentoAte?: string | undefined;
  readonly valorMinimo?: Dinheiro | undefined;
  readonly valorMaximo?: Dinheiro | undefined;
}

/** `GET /aprovacoes` (S5.5c). */
export interface EntradaListarAprovacoes extends FiltrosDasPendentes {
  readonly cursor?: string | undefined;
  readonly limite: number;
}

/**
 * `valorMinimo` ≤ `valorMaximo` (o mesmo valor vale); o erro aponta o máximo. Com outro erro, o valor pode
 * ainda ser o texto recebido: não compara.
 */
function exigirFaixa({ valorMinimo, valorMaximo }: FiltrosDasPendentes, contexto: z.RefinementCtx): void {
  if (contexto.issues.length > 0) return;
  if (valorMinimo === undefined || valorMaximo === undefined || !valorMinimo.maiorQue(valorMaximo)) return;
  contexto.addIssue({
    code: 'custom',
    message: 'O mínimo não pode ser maior que o máximo',
    path: ['valorMaximo'],
  });
}

export class ListarAprovacoesValidator extends ValidadorEntrada<EntradaListarAprovacoes> {
  protected readonly schema = z
    .object({
      ...PaginacaoSchema.shape,
      pessoaId: UuidSchema.optional().describe('Fornecedor do título'),
      vencimentoAte: DataSchema.optional().describe(
        'Alguma parcela não cancelada vence até esta data (inclusive)',
      ),
      valorMinimo: DinheiroSchema.optional().describe('Total do título a partir deste valor (inclusive)'),
      valorMaximo: DinheiroSchema.optional().describe('Total do título até este valor (inclusive)'),
    })
    .strict()
    .superRefine(exigirFaixa);
}
