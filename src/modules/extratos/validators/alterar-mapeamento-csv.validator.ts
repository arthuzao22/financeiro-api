import { z } from 'zod';
import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import {
  algumCampoAlemDaVersao,
  NomeDeCadastroSchema,
} from '../../../shared/validators/campos-de-cadastro.js';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { ConfigDoMapeamentoSchema } from './config-do-mapeamento.js';

/** `PATCH /mapeamentos-csv/:id`: ausente mantém. A conta não muda. */
export interface EntradaAlterarMapeamentoCsv {
  readonly versao: number;
  readonly nome?: string | undefined;
  readonly config?: MapeamentoCsv | undefined;
  readonly ativo?: boolean | undefined;
}

export class AlterarMapeamentoCsvValidator extends ValidadorEntrada<EntradaAlterarMapeamentoCsv> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida do modelo (409 estado_alterado se mudou)'),
      nome: NomeDeCadastroSchema.optional(),
      config: ConfigDoMapeamentoSchema.optional().describe('Inteira: não há alteração campo a campo'),
      ativo: z.boolean().optional().describe('false desativa: o modelo não serve mais para importar'),
    })
    .strict()
    .superRefine(algumCampoAlemDaVersao)
    .meta({ minProperties: 2 });
}
