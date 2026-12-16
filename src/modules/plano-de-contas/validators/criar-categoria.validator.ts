import { z } from 'zod';
import { NATUREZAS, type CodigoDeNatureza } from '../../../domain/plano-de-contas/natureza.js';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CodigoSchema, NomeDoPlanoSchema } from './campos-do-plano.js';

/** `POST /categorias`: todos os campos obrigatórios; nasce ativa e sem função. */
export interface EntradaCriarCategoria {
  readonly codigo: string;
  readonly nome: string;
  readonly paiId: string | null;
  readonly natureza: CodigoDeNatureza;
  readonly analitica: boolean;
  readonly linhaDreId: string | null;
}

export class CriarCategoriaValidator extends ValidadorEntrada<EntradaCriarCategoria> {
  protected readonly schema = z
    .object({
      codigo: CodigoSchema.describe('Único na empresa, entre ativas e inativas'),
      nome: NomeDoPlanoSchema,
      paiId: UuidSchema.nullable().describe('Categoria pai (sintética, mesma natureza, ativa); null na raiz'),
      natureza: z.enum(NATUREZAS),
      analitica: z.boolean().describe('Analítica recebe lançamentos; sintética só agrupa'),
      linhaDreId: UuidSchema.nullable().describe(
        'Linha soma ativa da DRE: obrigatória na analítica não patrimonial; null na sintética e na patrimonial',
      ),
    })
    .strict();
}
