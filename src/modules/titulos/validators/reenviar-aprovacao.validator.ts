import { z } from 'zod';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /titulos/:id/reenviar-aprovacao` (S5.7): só a versão lida do título, sem justificativa (D67). */
export interface EntradaReenviarAprovacao {
  readonly versao: number;
}

export class ReenviarAprovacaoValidator extends ValidadorEntrada<EntradaReenviarAprovacao> {
  protected readonly schema = z
    .object({ versao: VersaoSchema.describe('A versão lida do título (409 estado_alterado se mudou)') })
    .strict();
}
