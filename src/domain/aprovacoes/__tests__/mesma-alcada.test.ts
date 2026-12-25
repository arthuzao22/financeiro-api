import { describe, expect, it } from 'vitest';
import { mesmaAlcada, type AlcadaComparada } from '../mesma-alcada.js';
import { nivelDe, nivelDoPapel } from './apoio.js';

const alcada = (niveis: AlcadaComparada['niveis'], id = 'r1'): AlcadaComparada => ({ regra: { id }, niveis });
const ATUAL = alcada([nivelDe(1, ['ana', 'bia']), nivelDoPapel(2)]);

describe('mesmaAlcada (D76 b)', () => {
  it.each<[string, AlcadaComparada, boolean]>([
    ['iguais', alcada([nivelDe(1, ['ana', 'bia']), nivelDoPapel(2)]), true],
    ['pessoas e níveis em outra ordem', alcada([nivelDoPapel(2), nivelDe(1, ['bia', 'ana'])]), true],
    ['outra regra com os mesmos níveis', alcada(ATUAL.niveis, 'r2'), false],
    ['outra pessoa', alcada([nivelDe(1, ['ana', 'davi']), nivelDoPapel(2)]), false],
    ['outro mínimo', alcada([nivelDe(1, ['ana', 'bia'], 2), nivelDoPapel(2)]), false],
    ['um nível a menos', alcada([nivelDe(1, ['ana', 'bia'])]), false],
    ['papel no lugar das pessoas', alcada([nivelDoPapel(1), nivelDoPapel(2)]), false],
  ])('%s → %s', (_nome, outra, esperado) => {
    expect(mesmaAlcada(ATUAL, outra)).toBe(esperado);
  });
});
