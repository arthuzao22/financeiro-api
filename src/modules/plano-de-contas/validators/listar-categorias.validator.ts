import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { FiltroAtivoSchema } from './campos-do-plano.js';

/** `GET /categorias?ativo=`. */
export interface EntradaListarCategorias {
  readonly ativo?: boolean | undefined;
}

export class ListarCategoriasValidator extends ValidadorEntrada<EntradaListarCategorias> {
  protected readonly schema = z.object({ ativo: FiltroAtivoSchema }).strict();
}
