import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { FORMATOS_DA_LINHA, LinhaDigitavelSchema } from './campos-do-titulo.js';

/** `POST /titulos/ler-linha-digitavel` (S4.9, D59 b): só a linha, como veio. */
export interface EntradaLerLinhaDigitavel {
  /** Aparada; a leitura e os DVs são do domínio (422 `linha_digitavel_invalida`). */
  readonly linhaDigitavel: string;
}

export class LerLinhaDigitavelValidator extends ValidadorEntrada<EntradaLerLinhaDigitavel> {
  protected readonly schema = z
    .object({
      linhaDigitavel: LinhaDigitavelSchema.describe(FORMATOS_DA_LINHA),
    })
    .strict();
}
