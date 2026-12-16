import { z } from 'zod';
import { FiltroAtivoSchema } from '../../../shared/validators/campos-de-cadastro.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `GET /centros-custo?ativo=`. */
export interface EntradaListarCentrosDeCusto {
  readonly ativo?: boolean | undefined;
}

export class ListarCentrosDeCustoValidator extends ValidadorEntrada<EntradaListarCentrosDeCusto> {
  protected readonly schema = z.object({ ativo: FiltroAtivoSchema }).strict();
}
