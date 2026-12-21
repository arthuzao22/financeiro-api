import { z } from 'zod';
import { TIPOS_DE_ANEXO, type TipoDeAnexo } from '../../../domain/titulos/anexos-do-titulo.js';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /titulos/:id/anexos` (S4.8, D58 k): um arquivo já enviado e confirmado, e o tipo. */
export interface EntradaAnexarArquivo {
  readonly arquivoId: string;
  readonly tipo: TipoDeAnexo;
}

export class AnexarArquivoValidator extends ValidadorEntrada<EntradaAnexarArquivo> {
  protected readonly schema = z
    .object({
      arquivoId: UuidSchema.describe('Arquivo da empresa, confirmado, da categoria anexo_titulo'),
      tipo: z.enum(TIPOS_DE_ANEXO),
    })
    .strict();
}
