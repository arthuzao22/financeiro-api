import { z } from 'zod';
import { PaginacaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CamposDoFiltroDeTitulos, ordemDosPeriodos, type FiltrosDosTitulos } from './filtros-dos-titulos.js';

/** `GET /titulos`: filtros (D53) mais cursor e limite. */
export interface EntradaListarTitulos extends FiltrosDosTitulos {
  readonly cursor?: string | undefined;
  readonly limite: number;
}

export class ListarTitulosValidator extends ValidadorEntrada<EntradaListarTitulos> {
  protected readonly schema = z
    .object({ ...PaginacaoSchema.shape, ...CamposDoFiltroDeTitulos })
    .strict()
    .superRefine(ordemDosPeriodos);
}
