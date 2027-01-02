import { z } from 'zod';
import { JustificativaSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /recorrencias/:id/pular-atrasadas` (D121 c). */
export interface EntradaPularAtrasadas {
  readonly versao: number;
  /** Exigida no service (422). */
  readonly justificativa?: string | undefined;
}

export class PularAtrasadasValidator extends ValidadorEntrada<EntradaPularAtrasadas> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida da recorrência (409 estado_alterado se mudou)'),
      justificativa: JustificativaSchema.describe('Obrigatória, de 10 a 500 caracteres (422)'),
    })
    .strict();
}
