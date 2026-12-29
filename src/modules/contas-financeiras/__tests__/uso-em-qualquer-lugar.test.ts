import { expect, it } from 'vitest';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { UsoNoExtratoRepository } from '../../extratos/repositories/uso-no-extrato.repository.js';
import { UsoEmQualquerLugar } from '../services/uso-em-qualquer-lugar.js';
import type { VerificadorDeUsoDaConta } from '../services/verificador-de-uso-da-conta.js';

const lugar = (...ids: string[]): VerificadorDeUsoDaConta => ({
  contasEmUso: async () => Promise.resolve(new Set(ids)),
});

it('D48 (c): basta um dos lugares usar a conta', async () => {
  const uso = new UsoEmQualquerLugar([lugar('a', 'b'), lugar('b', 'c')]);
  expect(await uso.contasEmUso(txInerte(), 'empresa', ['a', 'b', 'c', 'd'])).toEqual(
    new Set(['a', 'b', 'c']),
  );
});

it('sem contas, não consulta o extrato (a transação inerte falharia)', async () => {
  expect((await new UsoNoExtratoRepository().contasEmUso(txInerte(), 'empresa', [])).size).toBe(0);
});
