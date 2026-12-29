import { z } from 'zod';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /importacoes/:id/descartar` (S7.4). */
export interface EntradaDescartarImportacao {
  readonly versao: number;
}

export class DescartarImportacaoValidator extends ValidadorEntrada<EntradaDescartarImportacao> {
  protected readonly schema = z
    .object({ versao: VersaoSchema.describe('A versão lida da importação (409 estado_alterado se mudou)') })
    .strict();
}
