import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `GET /plataforma/planos?ativo=true|false`: sem o filtro, todos. Sem paginação (catálogo curto). */
export interface EntradaListarPlanos {
  readonly ativo?: boolean | undefined;
}

export class ListarPlanosValidator extends ValidadorEntrada<EntradaListarPlanos> {
  protected readonly schema = z
    .object({
      ativo: z
        .enum(['true', 'false'])
        .optional()
        .transform((valor) => (valor === undefined ? undefined : valor === 'true')),
    })
    .strict();
}
