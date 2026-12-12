import type { ZodType } from 'zod';
import { ErroValidacao } from '../errors/index.js';

/**
 * Camada 1 de validação: formato da entrada. Uma subclasse por ação.
 * Nunca acessa banco (isso é Regra). O mesmo schema alimenta o OpenAPI.
 */
export abstract class ValidadorEntrada<T> {
  protected abstract readonly schema: ZodType<T>;

  validar(dados: unknown): T {
    const resultado = this.schema.safeParse(dados);
    if (resultado.success) return resultado.data;
    throw ErroValidacao.deZod(resultado.error);
  }

  paraOpenApi(): ZodType<T> {
    return this.schema;
  }
}
