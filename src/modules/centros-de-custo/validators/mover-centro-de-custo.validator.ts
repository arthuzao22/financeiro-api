import { z } from 'zod';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { PaiDoCentroSchema } from './campos-do-centro-de-custo.js';

/** `POST /centros-custo/:id/mover`: o novo pai (null = raiz). */
export interface EntradaMoverCentroDeCusto {
  readonly versao: number;
  readonly paiId: string | null;
}

export class MoverCentroDeCustoValidator extends ValidadorEntrada<EntradaMoverCentroDeCusto> {
  protected readonly schema = z.object({ versao: VersaoSchema, paiId: PaiDoCentroSchema }).strict();
}
