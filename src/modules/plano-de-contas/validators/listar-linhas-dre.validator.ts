import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { FiltroAtivoSchema } from './campos-do-plano.js';

/** `GET /dre/estrutura?ativo=`. */
export interface EntradaListarLinhasDre {
  readonly ativo?: boolean | undefined;
}

export class ListarLinhasDreValidator extends ValidadorEntrada<EntradaListarLinhasDre> {
  protected readonly schema = z.object({ ativo: FiltroAtivoSchema }).strict();
}
