import { z } from 'zod';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /aprovacoes/:id/aprovar` (S5.5b). */
export interface EntradaAprovarSolicitacao {
  readonly versao: number;
}

export class AprovarSolicitacaoValidator extends ValidadorEntrada<EntradaAprovarSolicitacao> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida da solicitação, não a do título (409 estado_alterado)'),
    })
    .strict();
}
