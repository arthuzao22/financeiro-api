import { z } from 'zod';
import { NATUREZAS, type CodigoDeNatureza } from '../../../domain/plano-de-contas/natureza.js';
import { UuidSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { algumCampoAlemDaVersao, CodigoSchema, NomeDoPlanoSchema } from './campos-do-plano.js';

/**
 * `PATCH /categorias/:id`: ausente mantém. O pai muda só por `mover`, a situação por `ativar` e
 * `desativar`, a função por `atribuir-funcao`.
 */
export interface EntradaAlterarCategoria {
  readonly versao: number;
  readonly codigo?: string | undefined;
  readonly nome?: string | undefined;
  readonly natureza?: CodigoDeNatureza | undefined;
  readonly analitica?: boolean | undefined;
  readonly linhaDreId?: string | null | undefined;
}

export class AlterarCategoriaValidator extends ValidadorEntrada<EntradaAlterarCategoria> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema,
      codigo: CodigoSchema.optional(),
      nome: NomeDoPlanoSchema.optional(),
      natureza: z.enum(NATUREZAS).optional().describe('Só em categoria sem filhas'),
      analitica: z.boolean().optional().describe('Só em categoria sem filhas'),
      linhaDreId: UuidSchema.nullable()
        .optional()
        .describe('null tira a linha (exigido ao virar sintética ou patrimonial)'),
    })
    .strict()
    .superRefine(algumCampoAlemDaVersao)
    .meta({ minProperties: 2 });
}
