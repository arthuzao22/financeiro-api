import { z } from 'zod';
import { FiltroAtivoSchema } from '../../../shared/validators/campos-de-cadastro.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `GET /aprovacoes/regras?ativo=`: sem paginação (até 100 por empresa). */
export interface EntradaListarRegras {
  readonly ativo?: boolean | undefined;
}

export class ListarRegrasDeAprovacaoValidator extends ValidadorEntrada<EntradaListarRegras> {
  protected readonly schema = z.object({ ativo: FiltroAtivoSchema }).strict();
}
