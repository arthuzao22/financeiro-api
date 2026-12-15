import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `DELETE /plataforma/grupos/:id/empresas/:organizacaoId`. */
export interface ParametrosDaEmpresaNoGrupo {
  readonly id: string;
  readonly organizacaoId: string;
}

export class EmpresaDoGrupoValidator extends ValidadorEntrada<ParametrosDaEmpresaNoGrupo> {
  protected readonly schema = z.object({ id: UuidSchema, organizacaoId: UuidSchema }).strict();
}
