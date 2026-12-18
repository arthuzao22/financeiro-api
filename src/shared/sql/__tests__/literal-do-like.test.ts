import { describe, expect, it } from 'vitest';
import { literalDoLike } from '../literal-do-like.js';

describe('literalDoLike', () => {
  it('envolve o texto comum em % (contém)', () => {
    expect(literalDoLike('aluguel')).toBe('%aluguel%');
  });

  it('escapa % e _ para a busca ser literal', () => {
    expect(literalDoLike('50%')).toBe('%50\\%%');
    expect(literalDoLike('a_b')).toBe('%a\\_b%');
  });

  it('escapa a própria barra invertida', () => {
    expect(literalDoLike('c:\\x')).toBe('%c:\\\\x%');
  });

  it('escapa todos os curingas repetidos', () => {
    expect(literalDoLike('%%__')).toBe('%\\%\\%\\_\\_%');
  });
});
