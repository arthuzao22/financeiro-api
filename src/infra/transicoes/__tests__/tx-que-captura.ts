import { PrismaPg } from '@prisma/adapter-pg';
import { vi } from 'vitest';
import type { Tx } from '../../db/banco.js';
import { Prisma, PrismaClient } from '../../db/generated/client.js';

/** SQL capturado: texto com `$n` e os valores que iriam como parâmetros. */
export interface SqlCapturado {
  readonly texto: string;
  readonly valores: readonly unknown[];
}

interface Respostas {
  /** Linhas devolvidas por `$queryRaw`. */
  readonly linhas?: readonly unknown[];
  /** Linhas afetadas devolvidas por `$executeRaw`. */
  readonly afetadas?: number;
}

/** Promessa com a marca que o tipo `PrismaPromise` exige. */
function promessaPrisma<T>(valor: T): Prisma.PrismaPromise<T> {
  const promessa = Promise.resolve(valor);
  return {
    then: promessa.then.bind(promessa),
    catch: promessa.catch.bind(promessa),
    finally: promessa.finally.bind(promessa),
    [Symbol.toStringTag]: 'PrismaPromise',
  };
}

function capturar(query: TemplateStringsArray | Prisma.Sql, valores: unknown[]): SqlCapturado {
  const sql = query instanceof Prisma.Sql ? query : Prisma.sql(query, ...valores);
  return { texto: sql.text.replace(/\s+/g, ' ').trim(), valores: sql.values };
}

/**
 * Um `PrismaClient` de verdade (é um `Tx` sem `as`) que nunca conecta: o endereço não existe e
 * `$queryRaw`/`$executeRaw` são trocados por espiões que só registram o SQL montado.
 */
export function txQueCaptura(respostas: Respostas = {}): {
  readonly tx: Tx;
  readonly capturados: SqlCapturado[];
} {
  const capturados: SqlCapturado[] = [];
  const cliente = new PrismaClient({
    adapter: new PrismaPg({ connectionString: 'postgresql://ninguem@127.0.0.1:1/inexistente' }),
  });
  vi.spyOn(cliente, '$queryRaw').mockImplementation((query, ...valores: unknown[]) => {
    capturados.push(capturar(query, valores));
    return promessaPrisma(respostas.linhas ?? []);
  });
  vi.spyOn(cliente, '$executeRaw').mockImplementation((query, ...valores: unknown[]) => {
    capturados.push(capturar(query, valores));
    return promessaPrisma(respostas.afetadas ?? 1);
  });
  return { tx: cliente, capturados };
}
