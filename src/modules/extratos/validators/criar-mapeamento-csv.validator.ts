import { z } from 'zod';
import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import { NomeDeCadastroSchema } from '../../../shared/validators/campos-de-cadastro.js';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { ConfigDoMapeamentoSchema } from './config-do-mapeamento.js';

/** `POST /mapeamentos-csv`: todos os campos obrigatórios; nasce ativo. */
export interface EntradaCriarMapeamentoCsv {
  readonly contaId: string | null;
  readonly nome: string;
  readonly config: MapeamentoCsv;
}

export class CriarMapeamentoCsvValidator extends ValidadorEntrada<EntradaCriarMapeamentoCsv> {
  protected readonly schema = z
    .object({
      contaId: UuidSchema.nullable().describe(
        'Só esta conta usa o modelo; null: qualquer conta da empresa. Não muda depois',
      ),
      nome: NomeDeCadastroSchema.describe('Único entre os modelos ativos da mesma conta (ou dos gerais)'),
      config: ConfigDoMapeamentoSchema,
    })
    .strict();
}
