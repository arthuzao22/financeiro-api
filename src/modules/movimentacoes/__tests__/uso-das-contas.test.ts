import { expect, it } from 'vitest';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { UsoDasContasRepository } from '../repositories/uso-das-contas.repository.js';

it('sem contas, não consulta o livro (a transação inerte falharia)', async () => {
  const uso = await new UsoDasContasRepository().contasEmUso(txInerte(), 'empresa', []);
  expect(uso.size).toBe(0);
});
