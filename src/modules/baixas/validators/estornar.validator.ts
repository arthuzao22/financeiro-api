import { z } from 'zod';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { JustificativaSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { DataDeNegocioSchema } from '../../titulos/validators/campos-do-titulo.js';

/** `POST /movimentacoes/:id/estornar` (S6.7, D83 a; S6.8b). Sem `versao`: a movimentação não muda. */
export interface EntradaEstornar {
  readonly dataEfetiva: DataDeNegocio;
  /** Aparada; ausente, vazia ou curta → 422 `justificativa_obrigatoria` (RN-17, no service). */
  readonly justificativa?: string | undefined;
}

export class EstornarValidator extends ValidadorEntrada<EntradaEstornar> {
  protected readonly schema = z
    .object({
      dataEfetiva: DataDeNegocioSchema.describe(
        'Quando o dinheiro voltou, "AAAA-MM-DD": da data da movimentação até hoje, no fuso da empresa. Em ' +
          'erro de digitação, a data da própria movimentação; em pagamento devolvido, a da devolução',
      ),
      justificativa: JustificativaSchema.describe('Obrigatória, de 10 a 500 caracteres (RN-17)'),
    })
    .strict();
}
