// S7.4 (QA) · `levar` planeja a cada comando (`force_custom_plan`) só dentro da própria transação: sem isso, a conexão
// do pool guarda o plano de tabela pequena; se escapasse, mudaria o plano das outras rotas.
import { afterAll, expect, it } from 'vitest';
import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { ExtratoLinhasRepository } from '../repositories/extrato-linhas.repository.js';

afterAll(encerrarTudo);

const Conexao = z.tuple([z.object({ pid: z.number(), modo: z.string() })]);

async function conexao(tx: Tx): Promise<z.infer<typeof Conexao>[0]> {
  const linhas = await tx.$queryRaw`
    select pg_backend_pid() as pid, current_setting('plan_cache_mode') as modo`;
  return Conexao.parse(linhas)[0];
}

it('plan_cache_mode vale depois de levar e volta ao padrão no COMMIT, na mesma conexão', async () => {
  const ator = { organizacaoId: novoUuidV7(), usuarioId: novoUuidV7() };
  const importacao = { id: novoUuidV7(), organizacaoId: ator.organizacaoId };
  const lidas = await banco.comTenant(ator, async (tx) => {
    const antes = await conexao(tx);
    await new ExtratoLinhasRepository().levar(tx, { importacao, contaId: novoUuidV7(), aceitas: [] });
    return { antes, durante: await conexao(tx) };
  });
  const depois = await banco.comTenant(ator, conexao);
  const { pid } = lidas.antes;
  expect({ ...lidas, depois }).toEqual({
    antes: { pid, modo: 'auto' },
    durante: { pid, modo: 'force_custom_plan' },
    depois: { pid, modo: 'auto' },
  });
});
