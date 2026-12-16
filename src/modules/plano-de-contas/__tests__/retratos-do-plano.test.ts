import { describe, expect, it } from 'vitest';
import type { CamposDaCategoria } from '../repositories/categorias.repository.js';
import { camposMudadosDaCategoria, camposMudadosDaLinha } from '../services/retratos-do-plano.js';

const LINHA_A = '019b0000-0000-7000-8000-0000000000a1';
const LINHA_B = '019b0000-0000-7000-8000-0000000000b1';

const ATUAL: CamposDaCategoria = {
  codigo: '4.02.11',
  nome: 'Outras despesas administrativas',
  paiId: '019b0000-0000-7000-8000-0000000000c1',
  natureza: 'despesa',
  analitica: true,
  linhaDreId: LINHA_A,
  ativo: true,
};

describe('camposMudadosDaCategoria (D47 a: natureza e linha da DRE sempre em par)', () => {
  it('muda só a linha → natureza e linhaDreId', () => {
    expect(camposMudadosDaCategoria(ATUAL, { ...ATUAL, linhaDreId: LINHA_B })).toEqual([
      'natureza',
      'linhaDreId',
    ]);
  });

  it('muda só a natureza → natureza e linhaDreId', () => {
    expect(camposMudadosDaCategoria(ATUAL, { ...ATUAL, natureza: 'custo' })).toEqual([
      'natureza',
      'linhaDreId',
    ]);
  });

  it('linha para null (virar sintética) → analitica e o par', () => {
    const nova = { ...ATUAL, analitica: false, linhaDreId: null };
    expect(camposMudadosDaCategoria(ATUAL, nova)).toEqual(['natureza', 'analitica', 'linhaDreId']);
  });

  it('muda só o nome → só nome', () => {
    expect(camposMudadosDaCategoria(ATUAL, { ...ATUAL, nome: 'Outras' })).toEqual(['nome']);
  });

  it('nada muda → lista vazia', () => {
    expect(camposMudadosDaCategoria(ATUAL, { ...ATUAL })).toEqual([]);
  });
});

describe('camposMudadosDaLinha', () => {
  const linha = { codigo: 'custos', nome: 'Custos', sinal: 'negativo' } as const;

  it('só os campos que mudaram, na ordem codigo, nome, sinal', () => {
    expect(camposMudadosDaLinha(linha, { ...linha, sinal: 'misto', codigo: 'c' })).toEqual([
      'codigo',
      'sinal',
    ]);
    expect(camposMudadosDaLinha(linha, { ...linha })).toEqual([]);
  });
});
