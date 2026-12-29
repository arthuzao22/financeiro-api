// S7.2b · migration 09b conciliacoes: o client do Prisma grava com o GRANT por coluna. Ele envia sozinho os
// valores padrão do schema; se um deles ficar fora do GRANT, a API quebra e só o SQL puro passa.
import { randomUUID } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import { Banco } from '../banco.js';
import { encerrarPools } from './cenario-de-cadastros.js';
import {
  criarEmpresaDeConciliacoes,
  importarValores,
  movimentacaoDe,
  situacaoDe,
} from './cenario-de-conciliacoes.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');

afterAll(async () => {
  await banco.encerrar();
  await encerrarPools();
});

it('conciliar e desfazer pelo Prisma', async () => {
  const e = await criarEmpresaDeConciliacoes();
  const { organizacaoId, contaId, usuarioId } = e;
  const { linhas } = await importarValores(e, ['-7.00', '-3.00']);
  const movimentacaoId = await movimentacaoDe(e, '-10.00');
  const id = randomUUID();
  const comum = { organizacaoId, conciliacaoId: id, contaId };
  await banco.comTenant(e, async (tx) => {
    await tx.conciliacao.create({ data: { id, organizacaoId, contaId, criadaPor: usuarioId } });
    await tx.conciliacaoItem.createMany({
      data: [
        ...linhas.map((extratoLinhaId) => ({ ...comum, id: randomUUID(), extratoLinhaId })),
        { ...comum, id: randomUUID(), movimentacaoId },
      ],
    });
  });
  expect(await situacaoDe(id)).toEqual({ status: 'ativa', itens: 3, ativos: 3 });
  const desfazer = { status: 'desfeita', desfeitaPor: usuarioId, justificativaDesfazer: 'Linha trocada' };
  await banco.comTenant(e, async (tx) =>
    tx.conciliacao.update({
      where: { id },
      data: { ...desfazer, versao: { increment: 1 }, updatedAt: new Date() },
    }),
  );
  expect(await situacaoDe(id)).toEqual({ status: 'desfeita', itens: 3, ativos: 0 });
});
