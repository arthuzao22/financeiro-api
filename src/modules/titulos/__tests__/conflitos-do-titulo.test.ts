import { describe, expect, it } from 'vitest';
import { ErroConflito } from '../../../shared/errors/index.js';
import { conflitoDoTitulo, traduzindoConflitosDoTitulo } from '../services/conflitos-do-titulo.js';

/** O 23505 como o Prisma 7 com o adapter-pg entrega (molde de `violacao-de-unicidade.test.ts`). */
const doAdapter = (originalCode: string, index: string): Error =>
  Object.assign(new Error('falha do banco'), {
    code: 'P2010',
    meta: {
      driverAdapterError: {
        cause: { originalCode, kind: 'UniqueConstraintViolation', constraint: { index } },
      },
    },
  });

describe('conflitoDoTitulo (RN-07a)', () => {
  it('RN-07a: 23505 de titulos_linha_digitavel_uk → 409 linha_digitavel_duplicada, sem detalhes', () => {
    const conflito = conflitoDoTitulo(doAdapter('23505', 'titulos_linha_digitavel_uk'));
    expect(conflito).toBeInstanceOf(ErroConflito);
    expect([conflito?.status, conflito?.codigo, conflito?.detalhes]).toEqual([
      409,
      'linha_digitavel_duplicada',
      {},
    ]);
  });

  it.each([
    ['23505 de outro índice', doAdapter('23505', 'titulos_organizacao_id_uk')],
    ['outro SQLSTATE no mesmo índice', doAdapter('23514', 'titulos_linha_digitavel_uk')],
    ['Error comum', new Error('23505')],
    ['null', null],
  ])('%s → null', (_caso, erro) => {
    expect(conflitoDoTitulo(erro)).toBeNull();
  });

  it('traduzindoConflitosDoTitulo troca o 23505 conhecido e deixa o resto passar como veio', async () => {
    await expect(
      traduzindoConflitosDoTitulo(async () =>
        Promise.reject(doAdapter('23505', 'titulos_linha_digitavel_uk')),
      ),
    ).rejects.toMatchObject({ codigo: 'linha_digitavel_duplicada' });
    const outro = new Error('outro');
    await expect(traduzindoConflitosDoTitulo(async () => Promise.reject(outro))).rejects.toBe(outro);
    await expect(traduzindoConflitosDoTitulo(async () => Promise.resolve(7))).resolves.toBe(7);
  });
});
