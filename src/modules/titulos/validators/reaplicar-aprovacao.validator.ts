import { z } from 'zod';
import { UuidSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /titulos/:id/reaplicar-aprovacao` (S5.5d): a solicitação pendente que a pessoa leu. */
export interface EntradaReaplicarAprovacao {
  /** Em minúsculas. */
  readonly solicitacaoId: string;
  readonly versao: number;
}

export class ReaplicarAprovacaoValidator extends ValidadorEntrada<EntradaReaplicarAprovacao> {
  protected readonly schema = z
    .object({
      solicitacaoId: UuidSchema.describe('A solicitação pendente do título, como lida'),
      versao: VersaoSchema.describe('A versão lida da solicitação, não a do título (409 estado_alterado)'),
    })
    .strict();
}
