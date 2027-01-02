import { PaginacaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `GET /recorrencias/:id/titulos`. */
export interface EntradaListarTitulosGerados {
  readonly cursor?: string | undefined;
  readonly limite: number;
}

export class ListarTitulosGeradosValidator extends ValidadorEntrada<EntradaListarTitulosGerados> {
  protected readonly schema = PaginacaoSchema;
}
