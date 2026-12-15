import type { z } from 'zod';
import { PaginacaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `GET /plataforma/grupos?cursor=&limite=`: mais recentes primeiro. */
export type EntradaListarGrupos = z.output<typeof PaginacaoSchema>;

export class ListarGruposValidator extends ValidadorEntrada<EntradaListarGrupos> {
  protected readonly schema = PaginacaoSchema;
}
