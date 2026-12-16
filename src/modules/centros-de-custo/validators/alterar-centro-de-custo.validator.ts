import { z } from 'zod';
import { algumCampoAlemDaVersao } from '../../../shared/validators/campos-de-cadastro.js';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CodigoDoCentroSchema, NomeDoCentroSchema } from './campos-do-centro-de-custo.js';

/** `PATCH /centros-custo/:id`: ausente mantém. O pai muda só por `mover`, a situação por `ativar`/`desativar`. */
export interface EntradaAlterarCentroDeCusto {
  readonly versao: number;
  readonly codigo?: string | undefined;
  readonly nome?: string | undefined;
}

export class AlterarCentroDeCustoValidator extends ValidadorEntrada<EntradaAlterarCentroDeCusto> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema,
      codigo: CodigoDoCentroSchema.optional(),
      nome: NomeDoCentroSchema.optional(),
    })
    .strict()
    .superRefine(algumCampoAlemDaVersao)
    .meta({ minProperties: 2 });
}
