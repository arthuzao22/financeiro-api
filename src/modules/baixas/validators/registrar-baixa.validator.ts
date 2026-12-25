import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { DescricaoSchema } from '../../titulos/validators/campos-do-titulo.js';
import { CAMPOS_DO_PAGAMENTO, type DadosDoPagamento } from './campos-do-pagamento.js';

/** `POST /titulos/:id/baixas` (S6.4b). */
export interface EntradaRegistrarBaixa extends DadosDoPagamento {
  readonly descricao?: string | undefined;
}

export class RegistrarBaixaValidator extends ValidadorEntrada<EntradaRegistrarBaixa> {
  protected readonly schema = z
    .object({
      ...CAMPOS_DO_PAGAMENTO,
      descricao: DescricaoSchema.optional().describe('Texto no livro; sem ele, a descrição do título'),
    })
    .strict();
}
