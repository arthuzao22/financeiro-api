import { describe, expect, it } from 'vitest';
import { ErroRegra } from '../../errors/index.js';
import { exigirJustificativa, TAMANHO_MINIMO_JUSTIFICATIVA } from '../justificativa.js';

function erroAoExigir(texto: string | undefined): ErroRegra {
  try {
    exigirJustificativa(texto);
  } catch (erro) {
    if (erro instanceof ErroRegra) return erro;
    throw erro;
  }
  throw new Error('deveria ter recusado a justificativa');
}

describe('exigirJustificativa', () => {
  it('o mínimo é 10 caracteres (decisão do usuário para toda a RN-17)', () => {
    expect(TAMANHO_MINIMO_JUSTIFICATIVA).toBe(10);
  });

  it.each([
    ['ausente', undefined],
    ['vazia', ''],
    ['só espaços', '            '],
    ['9 caracteres', 'a'.repeat(9)],
    ['9 caracteres com espaços em volta', `   ${'a'.repeat(9)}   `],
  ])('RN-17: recusa justificativa %s com 422 justificativa_obrigatoria', (_caso, texto) => {
    const erro = erroAoExigir(texto);
    expect(erro.status).toBe(422);
    expect(erro.codigo).toBe('justificativa_obrigatoria');
    expect(erro.detalhes).toEqual({ minimo: 10 });
  });

  it('RN-17: aceita 10 caracteres e devolve o texto aparado', () => {
    expect(exigirJustificativa('a'.repeat(10))).toBe('a'.repeat(10));
    expect(exigirJustificativa('  pagamento duplicado  ')).toBe('pagamento duplicado');
  });
});
