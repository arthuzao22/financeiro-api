import type { z } from 'zod';
import { PaginacaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `GET /equipe?cursor=&limite=`: o cursor é o `meta.proximoCursor` da página anterior. */
export type EntradaListarEquipe = z.output<typeof PaginacaoSchema>;

export class ListarEquipeValidator extends ValidadorEntrada<EntradaListarEquipe> {
  protected readonly schema = PaginacaoSchema;
}
