import { describe, expect, it } from 'vitest';
import { mensagemDaChecagem } from '../violacao-de-checagem.js';

/** Como o Prisma 7 com o adapter-pg entrega um erro do Postgres sem `constraint` (fora do 23505). */
const doAdapter = (cause: Record<string, unknown>): Error =>
  Object.assign(new Error('falha do banco'), {
    code: 'P2010',
    meta: { driverAdapterError: { cause: { kind: 'postgres', ...cause } } },
  });

describe('mensagemDaChecagem', () => {
  it('devolve a mensagem do 23514 (check_violation) do adapter', () => {
    const erro = doAdapter({ originalCode: '23514', originalMessage: 'categorias: recusado' });
    expect(mensagemDaChecagem(erro)).toBe('categorias: recusado');
  });

  it.each([
    ['outro SQLSTATE', doAdapter({ originalCode: '42501', originalMessage: 'categorias: recusado' })],
    ['23514 sem mensagem', doAdapter({ originalCode: '23514' })],
    ['Error comum', new Error('23514')],
    ['null', null],
  ])('devolve null para %s', (_caso, erro) => {
    expect(mensagemDaChecagem(erro)).toBeNull();
  });
});
