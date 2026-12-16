import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` de `POST /notificacoes/:id/lida`. */
export interface ParametrosDaNotificacao {
  readonly id: string;
}

export class IdDaNotificacaoValidator extends ValidadorEntrada<ParametrosDaNotificacao> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
