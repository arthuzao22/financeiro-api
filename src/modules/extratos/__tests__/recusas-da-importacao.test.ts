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
    ...['extrato_linhas_fitid_uk', 'extrato_linhas_impressao_uk'].map((index) => ({
      nome: `23505 de ${index}`,
      erro: doBanco('23505', { constraint: { index } }),
      esperado: [409, 'previa_desatualizada'],
    })),
    {
      nome: '23514 da linha anterior ao corte',
      erro: doBanco('23514', {
        originalMessage: 'extrato_linhas: há linha anterior ao saldo inicial da conta',
      }),
      esperado: [409, 'previa_desatualizada'],
    },
    ...(
      [
        ['importacoes_extrato: importação vencida não se confirma', 422, 'importacao_expirada'],
        [
          'importacoes_extrato: há importação aberta na conta; descarte-a antes de desfazer',
          409,
          'importacao_em_andamento',
        ],
        [
          'extrato_linhas: linha conciliada não se anula; desfaça a conciliação antes',
          422,
          'importacao_com_conciliacao',
        ],
      ] as const
    ).map(([originalMessage, ...esperado]) => ({
      nome: originalMessage,
      erro: doBanco('42501', { originalMessage }),
      esperado: [...esperado],
    })),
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

  it.each([
    ['23514', 'extrato_linhas: a linha não é a que a prévia mostrou'],
    ['42501', 'extrato_linhas: possível duplicada só entra com justificativa'],
  ])('defeito nosso passa como veio: %s %s', async (codigo, originalMessage) => {
    const erro = doBanco(codigo, { originalMessage });
    await expect(recusando(erro)).rejects.toBe(erro);
  });
});
