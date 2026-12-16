import { z } from 'zod';
import {
  TIPOS_DE_CONTA_FINANCEIRA,
  type TipoDeContaFinanceira,
} from '../../../domain/contas-financeiras/tipo-de-conta-financeira.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `GET /contas?ativo=&tipo=`: sem filtro, todas (sem paginação: poucas por empresa). */
export interface EntradaListarContas {
  readonly ativo?: boolean | undefined;
  readonly tipo?: TipoDeContaFinanceira | undefined;
}

export class ListarContasValidator extends ValidadorEntrada<EntradaListarContas> {
  protected readonly schema = z
    .object({
      ativo: z
        .enum(['true', 'false'])
        .optional()
        .transform((valor) => (valor === undefined ? undefined : valor === 'true'))
        .describe('Sem o filtro, ativas e inativas'),
      tipo: z.enum(TIPOS_DE_CONTA_FINANCEIRA).optional(),
    })
    .strict();
}
