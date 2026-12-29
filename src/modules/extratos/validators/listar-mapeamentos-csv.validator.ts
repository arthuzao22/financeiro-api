import { z } from 'zod';
import { FiltroAtivoSchema } from '../../../shared/validators/campos-de-cadastro.js';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `GET /mapeamentos-csv`. */
export interface EntradaListarMapeamentosCsv {
  readonly contaId?: string | undefined;
  readonly ativo?: boolean | undefined;
}

export class ListarMapeamentosCsvValidator extends ValidadorEntrada<EntradaListarMapeamentosCsv> {
  protected readonly schema = z
    .object({
      contaId: UuidSchema.optional().describe('Os modelos que servem para a conta: os dela e os gerais'),
      ativo: FiltroAtivoSchema.describe('Sem o filtro, ativos e inativos'),
    })
    .strict();
}
