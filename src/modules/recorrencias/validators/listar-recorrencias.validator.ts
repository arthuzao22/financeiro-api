import { z } from 'zod';
import {
  STATUS_DA_RECORRENCIA,
  type StatusDaRecorrencia,
} from '../../../domain/recorrencias/recorrencia.maquina.js';
import { TIPOS_DO_TITULO, type TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { PaginacaoSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Combinados com E; sem `status`, todas. */
export interface FiltrosDasRecorrencias {
  readonly status?: StatusDaRecorrencia | undefined;
  readonly tipo?: TipoDoTitulo | undefined;
  readonly pessoaId?: string | undefined;
}

export interface EntradaListarRecorrencias extends FiltrosDasRecorrencias {
  readonly cursor?: string | undefined;
  readonly limite: number;
}

export class ListarRecorrenciasValidator extends ValidadorEntrada<EntradaListarRecorrencias> {
  protected readonly schema = z
    .object({
      ...PaginacaoSchema.shape,
      status: z.enum(STATUS_DA_RECORRENCIA).optional().describe('Ausente: todas'),
      tipo: z.enum(TIPOS_DO_TITULO).optional(),
      pessoaId: UuidSchema.optional(),
    })
    .strict();
}
