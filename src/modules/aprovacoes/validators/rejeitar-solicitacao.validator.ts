import { z } from 'zod';
import { JustificativaSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /aprovacoes/:id/rejeitar` (S5.5b). */
export interface EntradaRejeitarSolicitacao {
  readonly versao: number;
  /** Ausente, vazia ou curta → 422 `justificativa_obrigatoria` (RN-12, RN-17), no service. */
  readonly justificativa?: string | undefined;
}

export class RejeitarSolicitacaoValidator extends ValidadorEntrada<EntradaRejeitarSolicitacao> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida da solicitação, não a do título (409 estado_alterado)'),
      justificativa: JustificativaSchema.describe('Obrigatória, de 10 a 500 caracteres (RN-12, RN-17)'),
    })
    .strict();
}
