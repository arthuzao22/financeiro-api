import { z } from 'zod';
import { JustificativaSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /titulos/:id/cancelar` (S4.7, D57 a): a versão lida do título e a justificativa. */
export interface EntradaCancelarTitulo {
  readonly versao: number;
  /** Aparada; ausente, vazia ou curta → 422 `justificativa_obrigatoria` (RN-17, no executor). */
  readonly justificativa?: string | undefined;
}

export class CancelarTituloValidator extends ValidadorEntrada<EntradaCancelarTitulo> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida do título (409 estado_alterado se mudou)'),
      justificativa: JustificativaSchema.describe(
        'Obrigatória, de 10 a 500 caracteres (RN-17); vira o canceladoMotivo',
      ),
    })
    .strict();
}
