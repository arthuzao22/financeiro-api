import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de uma solicitação de aprovação (não é o id do título). */
export interface ParametrosDaSolicitacao {
  readonly id: string;
}

export class IdDaSolicitacaoValidator extends ValidadorEntrada<ParametrosDaSolicitacao> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
