import { z } from 'zod';
import { JustificativaSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /conciliacao/:id/desfazer` (S7.8b). Sem `versao`: a ativa é sempre a 1, e desfeita não volta. */
export interface EntradaDesfazerConciliacao {
  /** Ausente, vazia ou curta → 422 `justificativa_obrigatoria` (RN-17, no executor). */
  readonly justificativa?: string | undefined;
}

export class DesfazerConciliacaoValidator extends ValidadorEntrada<EntradaDesfazerConciliacao> {
  protected readonly schema = z
    .object({
      justificativa: JustificativaSchema.describe('Obrigatória, de 10 a 500 caracteres (RN-17)'),
    })
    .strict();
}
