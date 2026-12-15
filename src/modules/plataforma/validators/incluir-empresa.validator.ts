import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /plataforma/grupos/:id/empresas`: só empresa ativa e sem grupo. */
export interface EntradaIncluirEmpresa {
  readonly organizacaoId: string;
}

export class IncluirEmpresaValidator extends ValidadorEntrada<EntradaIncluirEmpresa> {
  protected readonly schema = z.object({ organizacaoId: UuidSchema }).strict();
}
