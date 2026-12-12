import { z } from 'zod';
import { ValidadorEntrada } from '../validador-entrada.js';

const EsquemaExemplo = z.object({ nome: z.string().min(1), quantidade: z.number().int() }).strict();

export type CorpoExemplo = z.infer<typeof EsquemaExemplo>;

/** Subclasse mínima de ValidadorEntrada para os testes da camada de validação. */
export class ValidadorDeExemplo extends ValidadorEntrada<CorpoExemplo> {
  protected readonly schema = EsquemaExemplo;
}
