import { expect, it, vi } from 'vitest';
import { capturarAppErrorAssincrono } from '../../../domain/estados/__tests__/capturar-app-error.js';
import { REPETIDOS_DO_ESTORNO, traduzindoRecusasDoLivro } from '../services/recusas-do-livro.js';

it('D83 k: a recusa do banco ao estornar conciliada vira 422 movimentacao_conciliada, com aviso', async () => {
  const recusa = 'movimentacoes: movimentação conciliada não se estorna; desfaça a conciliação antes';
  const erro = Object.assign(new Error('banco'), {
    code: 'P2010',
    meta: { driverAdapterError: { cause: { originalCode: '42501', originalMessage: recusa } } },
  });
  const warn = vi.fn();
  const alvo = { movimentacaoId: 'm' };
  const traduzido = await capturarAppErrorAssincrono(async () =>
    traduzindoRecusasDoLivro({ logger: { warn }, repetidos: REPETIDOS_DO_ESTORNO, alvo }, async () =>
      Promise.reject(erro),
    ),
  );
  expect(traduzido).toMatchObject({ status: 422, codigo: 'movimentacao_conciliada' });
  expect(warn).toHaveBeenCalledWith(
    { ...alvo, recusa, codigo: 'movimentacao_conciliada' },
    'lançamento recusado pelo banco',
  );
});
