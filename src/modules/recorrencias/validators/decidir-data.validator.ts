import { z } from 'zod';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import {
  DataDeNegocioSchema,
  JustificativaSchema,
  VersaoSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /recorrencias/:id/pular` e `/confirmar-duplicidade` (D119 e, f). */
export interface EntradaDecidirData {
  readonly versao: number;
  readonly data: DataDeNegocio;
  /** Exigida no service (422). */
  readonly justificativa?: string | undefined;
}

export class DecidirDataValidator extends ValidadorEntrada<EntradaDecidirData> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida da recorrência (409 estado_alterado se mudou)'),
      data: DataDeNegocioSchema.describe('A proximaData lida (409 recorrencia_data_divergente se é outra)'),
      justificativa: JustificativaSchema.describe('Obrigatória, de 10 a 500 caracteres (422)'),
    })
    .strict();
}
