import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:id` das rotas de uma movimentação do livro. */
export interface ParametrosDaMovimentacao {
  readonly id: string;
}

export class IdDaMovimentacaoValidator extends ValidadorEntrada<ParametrosDaMovimentacao> {
  protected readonly schema = z.object({ id: UuidSchema }).strict();
}
