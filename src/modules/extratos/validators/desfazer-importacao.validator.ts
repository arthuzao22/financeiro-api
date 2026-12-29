import { z } from 'zod';
import { JustificativaSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /importacoes/:id/desfazer` (S7.4, D97). */
export interface EntradaDesfazerImportacao {
  readonly versao: number;
  /** Ausente, vazia ou curta → 422 `justificativa_obrigatoria` (RN-17, no executor). */
  readonly justificativa?: string | undefined;
}

export class DesfazerImportacaoValidator extends ValidadorEntrada<EntradaDesfazerImportacao> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida da importação (409 estado_alterado se mudou)'),
      justificativa: JustificativaSchema.describe('Obrigatória, de 10 a 500 caracteres (RN-17)'),
    })
    .strict();
}
