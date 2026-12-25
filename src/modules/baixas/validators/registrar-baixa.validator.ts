import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { DescricaoSchema } from '../../titulos/validators/campos-do-titulo.js';
import { CAMPOS_DO_PAGAMENTO, type DadosDoPagamento } from './campos-do-pagamento.js';

/** `POST /titulos/:id/baixas` (S6.4b, S6.5). O comprovante não entra no pedido de excesso (S6.4f2). */
export interface EntradaRegistrarBaixa extends DadosDoPagamento {
  readonly descricao?: string | undefined;
  readonly comprovanteArquivoId?: string | undefined;
}

export class RegistrarBaixaValidator extends ValidadorEntrada<EntradaRegistrarBaixa> {
  protected readonly schema = z
    .object({
      ...CAMPOS_DO_PAGAMENTO,
      descricao: DescricaoSchema.optional().describe('Texto no livro; sem ele, a descrição do título'),
      comprovanteArquivoId: UuidSchema.optional().describe(
        'Comprovante do pagamento ou do recebimento: arquivo da empresa, confirmado, da categoria anexo_baixa',
      ),
    })
    .strict();
}
