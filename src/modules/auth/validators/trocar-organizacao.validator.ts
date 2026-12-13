import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

export interface EntradaTrocarOrganizacao {
  organizacaoId: string;
}

export class TrocarOrganizacaoValidator extends ValidadorEntrada<EntradaTrocarOrganizacao> {
  protected readonly schema = z.object({ organizacaoId: UuidSchema }).strict();
}
