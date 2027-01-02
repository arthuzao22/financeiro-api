import { z } from 'zod';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import {
  DinheiroSchema,
  JustificativaSchema,
  VersaoSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `PATCH /recorrencias/:id/valores/:valorId` (D116 f): a vigência não muda. */
export interface EntradaCorrigirValor {
  readonly versao: number;
  readonly valor: Dinheiro;
  /** Aparada; exigida no service (422) ao reduzir o valor a receber (RN-17, D96). */
  readonly justificativa?: string | undefined;
}

export class CorrigirValorValidator extends ValidadorEntrada<EntradaCorrigirValor> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida da recorrência (409 estado_alterado se mudou)'),
      valor: DinheiroSchema.describe('O valor certo, na mesma vigência'),
      justificativa: JustificativaSchema.describe(
        'Obrigatória (10 a 500) ao reduzir o valor, em recorrência a receber (RN-17)',
      ),
    })
    .strict();
}
