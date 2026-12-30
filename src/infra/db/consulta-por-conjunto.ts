import { z } from 'zod';
import type { Tx } from './banco.js';

const Antes = z.tuple([z.object({ nestloop: z.string(), jit: z.string() })]);

/**
 * Roda UMA leitura com `enable_nestloop` e `jit` desligados e devolve os valores que estavam antes. Para cruzar
 * conjuntos grandes: com a estatística de antes de a empresa encher, o banco espera 1 linha e relê um conjunto
 * inteiro a cada linha do outro; sem laço, ele monta a tabela de hash com qualquer estatística.
 *
 * `ler` faz só a consulta, sem outra em paralelo na mesma `tx`. Sem `finally`: se a consulta falha, a transação
 * já caiu e o ROLLBACK desfaz o ajuste, que é local. Quem chama não captura o erro para seguir na transação.
 */
export async function consultarPorConjunto<T>(tx: Tx, ler: (tx: Tx) => Promise<T>): Promise<T> {
  const [{ nestloop, jit }] = Antes.parse(
    await tx.$queryRaw<unknown[]>`
      WITH antes AS MATERIALIZED (
        SELECT current_setting('enable_nestloop') AS nestloop, current_setting('jit') AS jit)
      SELECT nestloop, jit, set_config('enable_nestloop', 'off', true), set_config('jit', 'off', true)
        FROM antes`,
  );
  const lido = await ler(tx);
  await tx.$executeRaw`
    SELECT set_config('enable_nestloop', ${nestloop}, true), set_config('jit', ${jit}, true)`;
  return lido;
}
