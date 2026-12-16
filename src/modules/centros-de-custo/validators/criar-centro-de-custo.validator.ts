import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CodigoDoCentroSchema, NomeDoCentroSchema, PaiDoCentroSchema } from './campos-do-centro-de-custo.js';

/** `POST /centros-custo`: todos os campos obrigatórios; nasce ativo. */
export interface EntradaCriarCentroDeCusto {
  readonly codigo: string;
  readonly nome: string;
  readonly paiId: string | null;
}

export class CriarCentroDeCustoValidator extends ValidadorEntrada<EntradaCriarCentroDeCusto> {
  protected readonly schema = z
    .object({ codigo: CodigoDoCentroSchema, nome: NomeDoCentroSchema, paiId: PaiDoCentroSchema })
    .strict();
}
