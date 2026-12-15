import { z } from 'zod';
import { JustificativaSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import type { EntradaVersaoDaOrganizacao } from './versao-da-organizacao.validator.js';

/**
 * Rejeitar e suspender (RN-17): a versão lida e a justificativa. Ausente, vazia ou com menos de
 * 10 caracteres é recusada pelo service com 422 `justificativa_obrigatoria`.
 */
export class JustificativaDaOrganizacaoValidator extends ValidadorEntrada<EntradaVersaoDaOrganizacao> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema,
      justificativa: JustificativaSchema.describe('Obrigatória, de 10 a 500 caracteres (RN-17)'),
    })
    .strict();
}
