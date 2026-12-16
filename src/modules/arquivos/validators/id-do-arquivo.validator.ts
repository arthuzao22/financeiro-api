import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de um arquivo (`arquivos.id`). */
export interface ParametrosDoArquivo {
  readonly id: string;
}

export class IdDoArquivoValidator extends ValidadorEntrada<ParametrosDoArquivo> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
