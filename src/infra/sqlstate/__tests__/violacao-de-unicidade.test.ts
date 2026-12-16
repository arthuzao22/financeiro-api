import { describe, expect, it } from 'vitest';
import { ehViolacaoDeUnicidade, restricaoDaUnicidade } from '../violacao-de-unicidade.js';

const doAdapter = (originalCode: string, constraint?: object): Error =>
  Object.assign(new Error('falha do banco'), {
    code: 'P2010',
    meta: { driverAdapterError: { cause: { originalCode, kind: 'UniqueConstraintViolation', constraint } } },
  });

describe('restricaoDaUnicidade', () => {
  it('devolve o índice do 23505 do adapter', () => {
    expect(restricaoDaUnicidade(doAdapter('23505', { index: 'linhas_dre_ordem_uk' }))).toBe(
      'linhas_dre_ordem_uk',
    );
    expect(ehViolacaoDeUnicidade(doAdapter('23505', { index: 'linhas_dre_ordem_uk' }))).toBe(true);
  });

  it.each([
    ['23505 só com os campos', doAdapter('23505', { fields: ['organizacao_id', 'ordem'] })],
    ['23505 sem constraint', doAdapter('23505')],
    ['outro SQLSTATE com índice', doAdapter('23514', { index: 'categorias_sem_ciclo' })],
    ['Error comum', new Error('23505')],
    ['null', null],
  ])('devolve null para %s', (_caso, erro) => {
    expect(restricaoDaUnicidade(erro)).toBeNull();
  });
});
