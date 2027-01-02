import { z } from 'zod';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /recorrencias/:id/gerar-atrasadas` (D121 b). */
export interface EntradaGerarAtrasadas {
  readonly versao: number;
}

export class GerarAtrasadasValidator extends ValidadorEntrada<EntradaGerarAtrasadas> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida da recorrência (409 estado_alterado se mudou)'),
    })
    .strict();
}
