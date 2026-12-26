import { describe, expect, it } from 'vitest';
import { descricaoDoEstorno } from '../services/gravacao-do-estorno.js';

describe('descricaoDoEstorno (D83 m)', () => {
  it('a da original com o prefixo, cortada em 200 caracteres sem partir um emoji', () => {
    expect(descricaoDoEstorno('Aluguel')).toBe('Estorno: Aluguel');
    expect(descricaoDoEstorno('a'.repeat(191))).toBe(`Estorno: ${'a'.repeat(191)}`);
    expect(descricaoDoEstorno('🏠'.repeat(200))).toBe(`Estorno: ${'🏠'.repeat(191)}`);
  });
});
