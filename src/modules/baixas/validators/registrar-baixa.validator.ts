import { z } from 'zod';
import { JustificativaSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { DescricaoSchema } from '../../titulos/validators/campos-do-titulo.js';
import { CAMPOS_DO_PAGAMENTO, type DadosDoPagamento } from './campos-do-pagamento.js';

/** `POST /titulos/:id/baixas` (S6.4b, S6.5). O comprovante não entra no pedido de excesso (S6.4f2). */
export interface EntradaRegistrarBaixa extends DadosDoPagamento {
  readonly descricao?: string | undefined;
  readonly comprovanteArquivoId?: string | undefined;
  /** Exigida só do desconto acima do sugerido, ao receber → 422 `justificativa_obrigatoria` (D89). */
  readonly justificativa?: string | undefined;
}

export class RegistrarBaixaValidator extends ValidadorEntrada<EntradaRegistrarBaixa> {
  protected readonly schema = z
    .object({
      ...CAMPOS_DO_PAGAMENTO,
      descricao: DescricaoSchema.optional().describe('Texto no livro; sem ele, a descrição do título'),
      comprovanteArquivoId: UuidSchema.optional().describe(
        'Comprovante do pagamento ou do recebimento: arquivo da empresa, confirmado, da categoria anexo_baixa',
      ),
      justificativa: JustificativaSchema.describe(
        'Até 500 caracteres; mínimo de 10 quando exigida (RN-17). Obrigatória ao receber com ' +
          'desconto acima do sugerido; nos demais casos é opcional. Fica na auditoria',
      ),
    })
    .strict();
}
