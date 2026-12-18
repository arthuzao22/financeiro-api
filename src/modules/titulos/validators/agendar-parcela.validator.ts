import { z } from 'zod';
import type { PedidoDeAgendamento } from '../../../domain/titulos/agendamento-da-parcela.js';
import { UuidSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { DataDeNegocioSchema } from './campos-do-titulo.js';

/** `PATCH /parcelas/:id/agendamento` (D55 a): ausente mantém, `null` limpa; `versao` da parcela. */
export interface EntradaAgendarParcela extends PedidoDeAgendamento {
  readonly versao: number;
}

/** D55 (a): sem `dataProgramada` nem `contaPrevistaId` → 400. */
function algumCampo(entrada: PedidoDeAgendamento, contexto: z.RefinementCtx): void {
  if (entrada.dataProgramada !== undefined || entrada.contaPrevistaId !== undefined) return;
  contexto.addIssue({
    code: 'custom',
    message: 'Envie dataProgramada, contaPrevistaId ou os dois',
    path: [],
  });
}

export class AgendarParcelaValidator extends ValidadorEntrada<EntradaAgendarParcela> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida da parcela (409 estado_alterado se mudou)'),
      dataProgramada: DataDeNegocioSchema.nullable()
        .optional()
        .describe(
          'Quando pagar ou receber, "AAAA-MM-DD", a partir de hoje no fuso da empresa; null desagenda',
        ),
      contaPrevistaId: UuidSchema.nullable()
        .optional()
        .describe('Conta ativa da empresa onde se espera pagar ou receber; null tira'),
    })
    .strict()
    .superRefine(algumCampo)
    .meta({ minProperties: 2 });
}
