import { describe, expect, it } from 'vitest';
import { capturarAppErrorAssincrono } from '../../../domain/estados/__tests__/capturar-app-error.js';
import { traduzindoRecusasDaImportacao } from '../services/recusas-da-importacao.js';

/** Como o Prisma 7 com o adapter-pg entrega o erro do Postgres. */
const doBanco = (originalCode: string, extra: object): Error =>
  Object.assign(new Error('banco'), {
    code: 'P2010',
    meta: { driverAdapterError: { cause: { originalCode, ...extra } } },
  });

const recusando = async (erro: Error): Promise<never> =>
  traduzindoRecusasDaImportacao(async () => Promise.reject(erro));

describe('traduzindoRecusasDaImportacao', () => {
  it.each([
    {
      nome: '23505 da aberta',
      erro: doBanco('23505', { constraint: { index: 'importacoes_extrato_aberta_uk' } }),
      esperado: [409, 'importacao_em_andamento'],
    },
    {
      nome: 'a aberta que não venceu',
      erro: doBanco('42501', { originalMessage: 'importacoes_extrato: a importação ainda não venceu' }),
      esperado: [409, 'importacao_em_andamento'],
    },
    {
      nome: 'conta inativa ou caixa',
      erro: doBanco('42501', {
        originalMessage: 'importacoes_extrato: conta inativa ou caixa não importa extrato',
      }),
      esperado: [422, 'conta_nao_aceita_extrato'],
    },
  ])('$nome', async ({ erro, esperado }) => {
    const traduzido = await capturarAppErrorAssincrono(async () => recusando(erro));
    expect([traduzido.status, traduzido.codigo]).toEqual(esperado);
  });

  it('42501 de RLS ou GRANT e outro índice passam como vieram', async () => {
    const deRls = doBanco('42501', { originalMessage: 'permission denied for table importacoes_extrato' });
    await expect(recusando(deRls)).rejects.toBe(deRls);
    const outro = doBanco('23505', { constraint: { index: 'outro_uk' } });
    await expect(recusando(outro)).rejects.toBe(outro);
  });
});
