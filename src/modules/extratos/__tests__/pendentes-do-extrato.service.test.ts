// S7.9c · contagens e períodos por conta, da mesma empresa.
import { expect, it } from 'vitest';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { PendentesDoExtratoService } from '../services/pendentes-do-extrato.service.js';

it('por conta; quem não tem linha não aparece', async () => {
  const empresas: string[] = [];
  const servico = new PendentesDoExtratoService(
    {
      pendentesPorConta: async (_tx, empresa) => {
        empresas.push(empresa);
        return Promise.resolve([{ contaId: 'c1', linhas: 3 }]);
      },
    },
    {
      porConta: async (_tx, empresa) => {
        empresas.push(empresa);
        return Promise.resolve([{ contaId: 'c1', inicio: '2026-12-01', fim: '2026-12-20' }]);
      },
    },
  );
  expect(await servico.porConta(txInerte(), 'e1')).toEqual({
    linhas: new Map([['c1', 3]]),
    periodos: new Map([['c1', { inicio: '2026-12-01', fim: '2026-12-20' }]]),
  });
  expect(empresas).toEqual(['e1', 'e1']);
});
