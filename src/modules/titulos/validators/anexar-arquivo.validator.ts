import { z } from 'zod';
import { TIPOS_DE_ANEXO, type TipoDeAnexo } from '../../../domain/titulos/anexos-do-titulo.js';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /titulos/:id/anexos` (S4.8, D58 k; S6.4f2): um arquivo já enviado e confirmado, e o tipo. */
export interface EntradaAnexarArquivo {
  readonly arquivoId: string;
  readonly tipo: TipoDeAnexo;
  /** A baixa do título que o comprovante prova (D74 i). */
  readonly movimentacaoId?: string | undefined;
}

/** Só comprovante se liga a uma baixa (CHECK `titulo_anexos_comprovante_ck`). */
function soComprovanteTemBaixa(entrada: EntradaAnexarArquivo, contexto: z.RefinementCtx): void {
  if (entrada.movimentacaoId === undefined || entrada.tipo === 'comprovante') return;
  const message = 'Com movimentacaoId, o tipo precisa ser comprovante';
  contexto.addIssue({ code: 'custom', message, path: ['tipo'] });
}

export class AnexarArquivoValidator extends ValidadorEntrada<EntradaAnexarArquivo> {
  protected readonly schema = z
    .object({
      arquivoId: UuidSchema.describe(
        'Arquivo da empresa, confirmado, da categoria anexo_titulo; com movimentacaoId, anexo_baixa',
      ),
      tipo: z.enum(TIPOS_DE_ANEXO).describe('Com movimentacaoId, só comprovante'),
      movimentacaoId: UuidSchema.optional().describe(
        'A baixa deste título (baixas[].id) que o comprovante prova; exige também baixas.registrar',
      ),
    })
    .strict()
    .superRefine(soComprovanteTemBaixa);
}
