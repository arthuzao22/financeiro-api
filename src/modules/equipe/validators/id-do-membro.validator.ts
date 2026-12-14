import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de um membro: o id do vínculo (`organizacao_usuarios.id`). */
export interface ParametrosDoMembro {
  readonly id: string;
}

export class IdDoMembroValidator extends ValidadorEntrada<ParametrosDoMembro> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
