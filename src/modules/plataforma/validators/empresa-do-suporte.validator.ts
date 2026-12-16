import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `:organizacaoId` das rotas de suporte. */
export interface EmpresaDoSuporte {
  readonly organizacaoId: string;
}

export class EmpresaDoSuporteValidator extends ValidadorEntrada<EmpresaDoSuporte> {
  protected readonly schema = z.object({ organizacaoId: UuidSchema }).strict();
}
