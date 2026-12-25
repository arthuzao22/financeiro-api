import { z } from 'zod';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { DinheiroSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { DataDeNegocioSchema } from '../../titulos/validators/campos-do-titulo.js';

/** `GET /titulos/:id/baixas/previa` (S6.5b). Ausentes: hoje no fuso da empresa e o saldo da parcela. */
export interface EntradaPreviaDaBaixa {
  readonly parcelaId: string;
  readonly dataEfetiva?: DataDeNegocio | undefined;
  readonly principal?: Dinheiro | undefined;
}

export class PreviaDaBaixaValidator extends ValidadorEntrada<EntradaPreviaDaBaixa> {
  protected readonly schema = z
    .object({
      parcelaId: UuidSchema.describe('Parcela do título, aberta ou parcial'),
      dataEfetiva: DataDeNegocioSchema.optional().describe(
        'Quando o dinheiro sai ou entra, "AAAA-MM-DD": hoje (padrão) ou passado no fuso da empresa',
      ),
      principal: DinheiroSchema.refine((valor) => !valor.ehZero(), 'O principal precisa ser maior que zero')
        .optional()
        .describe('Quanto abater da parcela, sem encargos. Maior que zero; padrão: o saldo'),
    })
    .strict();
}
