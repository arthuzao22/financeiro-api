// S7.9b · os ajustes do planejador valem só na leitura e voltam ao que estavam, não ao padrão do banco.
import { afterAll, expect, it } from 'vitest';
import { Banco, type Tx } from '../banco.js';
import { consultarPorConjunto } from '../consulta-por-conjunto.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');

afterAll(async () => {
  await banco.encerrar();
});

interface Ajustes {
  readonly nestloop: string;
  readonly jit: string;
}

const ajustes = async (tx: Tx): Promise<Ajustes[]> =>
  tx.$queryRaw`select current_setting('enable_nestloop') as nestloop, current_setting('jit') as jit`;

it.each([
  { nestloop: 'on', jit: 'on' },
  { nestloop: 'on', jit: 'off' },
  { nestloop: 'off', jit: 'on' },
])('desliga na leitura e devolve %j', async (antes) => {
  const vistos = await banco.comSistema(async (tx) => {
    await tx.$executeRaw`
      select set_config('enable_nestloop', ${antes.nestloop}, true), set_config('jit', ${antes.jit}, true)`;
    return [await consultarPorConjunto(tx, ajustes), await ajustes(tx)];
  });
  expect(vistos).toEqual([[{ nestloop: 'off', jit: 'off' }], [antes]]);
});
