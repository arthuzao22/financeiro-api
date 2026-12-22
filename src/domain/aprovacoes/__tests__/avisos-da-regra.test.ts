import { describe, expect, it } from 'vitest';
import { avisosDaRegra } from '../avisos-da-regra.js';
import { montarNiveis } from '../montar-niveis.js';
import type { Aprovador, DadosDoNivel } from '../nivel.js';
import { nivelDe, nivelDoPapel } from './apoio.js';

const ana: Aprovador = { usuarioId: 'ana', papel: 'aprovador' };
const bia: Aprovador = { usuarioId: 'bia', papel: 'aprovador' };
const davi: Aprovador = { usuarioId: 'davi', papel: 'admin_empresa' };

interface Caso {
  readonly niveis: readonly DadosDoNivel[];
  readonly aptos: readonly Aprovador[];
  /** O nível avisado; null = sem aviso. */
  readonly nivel: number | null;
}

describe('avisosDaRegra (D61 g)', () => {
  it.each<[string, Caso]>([
    ['pessoa nomeada apta', { niveis: [nivelDe(1, ['ana'])], aptos: [ana], nivel: null }],
    ['pessoa nomeada que não pode aprovar', { niveis: [nivelDe(1, ['caio'])], aptos: [ana], nivel: 1 }],
    ['nível por papel com gente', { niveis: [nivelDoPapel(1, 2)], aptos: [ana, bia, davi], nivel: null }],
    ['nível por papel com gente de menos', { niveis: [nivelDoPapel(1, 2)], aptos: [ana, davi], nivel: 1 }],
    [
      'a mesma pessoa em dois níveis',
      { niveis: [nivelDe(1, ['ana']), nivelDe(2, ['ana'])], aptos: [ana, bia], nivel: 2 },
    ],
    [
      'remaneja: Ana só serve ao nível 2',
      { niveis: [nivelDe(1, ['ana', 'bia']), nivelDe(2, ['ana'])], aptos: [ana, bia], nivel: null },
    ],
    [
      'ninguém apto: só o primeiro nível',
      { niveis: [nivelDoPapel(1), nivelDoPapel(2)], aptos: [], nivel: 1 },
    ],
  ])('%s', (_caso, { niveis, aptos, nivel }) => {
    const esperado = nivel === null ? [] : [{ codigo: 'nivel_sem_aprovadores_suficientes', nivel }];
    expect(avisosDaRegra(montarNiveis(niveis), aptos)).toEqual(esperado);
  });

  it('no teto (10 níveis de 50 aprovações), 500 pessoas bastam e 499 não', () => {
    const niveis = montarNiveis(Array.from({ length: 10 }, (_, indice) => nivelDoPapel(indice + 1, 50)));
    const pessoas = (total: number): Aprovador[] =>
      Array.from({ length: total }, (_, indice) => ({ usuarioId: `p${String(indice)}`, papel: 'aprovador' }));
    expect(avisosDaRegra(niveis, pessoas(500))).toEqual([]);
    expect(avisosDaRegra(niveis, pessoas(499))).toEqual([
      { codigo: 'nivel_sem_aprovadores_suficientes', nivel: 10 },
    ]);
  });
});
