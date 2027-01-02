import { z } from 'zod';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import {
  DataDeNegocioSchema,
  DinheiroSchema,
  JustificativaSchema,
  VersaoSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import type { EntradaCorrigirValor } from './corrigir-valor.validator.js';

/** `POST /recorrencias/:id/valores` (D118 f). */
export interface EntradaAlterarValor extends EntradaCorrigirValor {
  readonly vigenteDesde: DataDeNegocio;
}

export class AlterarValorValidator extends ValidadorEntrada<EntradaAlterarValor> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida da recorrência (409 estado_alterado se mudou)'),
      valor: DinheiroSchema.describe('O valor dos títulos com vencimento a partir de vigenteDesde'),
      vigenteDesde: DataDeNegocioSchema.describe(
        'Do início ao fim da recorrência, sem repetir; pode ser antes de um título já gerado, que não muda',
      ),
      justificativa: JustificativaSchema.describe(
        'Obrigatória (10 a 500) quando o valor fica menor que o que valia nessa data, em recorrência a receber ' +
          '(RN-17)',
      ),
    })
    .strict();
}
