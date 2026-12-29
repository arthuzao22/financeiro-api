import { describe, expect, it } from 'vitest';
import { capturarAppErrorAssincrono } from '../../../domain/estados/__tests__/capturar-app-error.js';
import { traduzindoRecusasDaConciliacao } from '../services/recusas-da-conciliacao.js';

/** Como o Prisma 7 com o adapter-pg entrega o erro do Postgres. */
const doBanco = (originalCode: string, extra: object): Error =>
  Object.assign(new Error('banco'), {
    code: 'P2010',
    meta: { driverAdapterError: { cause: { originalCode, ...extra } } },
  });
const recusando = async (erro: Error): Promise<never> =>
  traduzindoRecusasDaConciliacao(async () => Promise.reject(erro));

describe('traduzindoRecusasDaConciliacao', () => {
  it.each([
    ['conciliacao_itens_linha_uk', 'linha_ja_conciliada'],
    ['conciliacao_itens_movimentacao_uk', 'movimentacao_ja_conciliada'],
  ])('23505 de %s → 409 %s', async (index, codigo) => {
    const erro = doBanco('23505', { constraint: { index } });
    expect(await capturarAppErrorAssincrono(async () => recusando(erro))).toMatchObject({
      status: 409,
      codigo,
    });
  });

  it.each([
    ['conciliacoes: conta inativa não se concilia', 'conta_inativa'],
    ['conciliacoes: linha de extrato anulada não se concilia', 'extrato_linha_anulada'],
  ])('42501 "%s" → 422 %s', async (originalMessage, codigo) => {
    const erro = doBanco('42501', { originalMessage });
    expect(await capturarAppErrorAssincrono(async () => recusando(erro))).toMatchObject({
      status: 422,
      codigo,
    });
  });

  it.each([
    ['42501', 'permission denied for table conciliacoes'],
    ['23514', 'conciliacoes: a soma das linhas do extrato não é igual à das movimentações'],
  ])('defeito nosso passa como veio: %s %s', async (codigo, originalMessage) => {
    const erro = doBanco(codigo, { originalMessage });
    await expect(recusando(erro)).rejects.toBe(erro);
  });
});
