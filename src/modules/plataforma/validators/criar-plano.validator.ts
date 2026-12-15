import { z } from 'zod';
import type { Modulo } from '../../../domain/permissoes/modulos.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { MensalidadeDoPlanoSchema, ModulosDoPlanoSchema, NomeDoPlanoSchema } from './campos-do-plano.js';

/** Código estável do plano: minúsculas, dígitos e `_`, começando por letra, de 2 a 40 caracteres. */
export const FORMATO_CODIGO_DO_PLANO = /^[a-z][a-z0-9_]{1,39}$/;

/** `POST /plataforma/planos`: o plano nasce ativo, com os módulos enviados (ou nenhum). */
export interface EntradaCriarPlano {
  readonly codigo: string;
  readonly nome: string;
  readonly mensalidade: Dinheiro;
  readonly modulos: readonly Modulo[];
}

export class CriarPlanoValidator extends ValidadorEntrada<EntradaCriarPlano> {
  protected readonly schema = z
    .object({
      codigo: z
        .string()
        .regex(FORMATO_CODIGO_DO_PLANO, 'Use minúsculas, dígitos e _, começando por letra (2 a 40)')
        .describe('Código estável do plano (não muda depois de criado)'),
      nome: NomeDoPlanoSchema,
      mensalidade: MensalidadeDoPlanoSchema,
      modulos: ModulosDoPlanoSchema.default([]),
    })
    .strict();
}
