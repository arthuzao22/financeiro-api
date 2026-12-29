import { describe, expect, it } from 'vitest';
import { CONTEXTO, lido, valores } from '../../__tests__/apoio.js';
import { colunaEmConflito } from '../coerencia-do-mapeamento.js';
import { LeitorCsv } from '../leitor-csv.js';
import type { MapeamentoCsv } from '../mapeamento-csv.js';
import { MODELO_GENERICO } from '../modelo-generico.js';

const BASE = MODELO_GENERICO.config;
const com = (troca: Partial<MapeamentoCsv>): MapeamentoCsv => ({ ...BASE, ...troca });

describe('colunaEmConflito', () => {
  it.each<[string, Partial<MapeamentoCsv>]>([
    ['o modelo genérico', {}],
    ['várias colunas na descrição', { colunasDaDescricao: ['Histórico', 'Detalhe'] }],
    ['documento que também entra na descrição', { colunaDoDocumento: 'Histórico' }],
    ['nomes que só diferem na caixa', { colunasDaDescricao: ['valor'] }],
  ])('aceita %s', (_caso, troca) => {
    expect(colunaEmConflito(com(troca))).toBeNull();
  });

  it.each<[string, string, Partial<MapeamentoCsv>]>([
    ['valor igual à data', 'Data', { valor: { modo: 'com_sinal', coluna: 'Data' } }],
    ['letra igual ao valor', 'V', { valor: { modo: 'com_dc', coluna: 'V', colunaDaLetra: 'V' } }],
    [
      'débito igual ao crédito',
      'V',
      { valor: { modo: 'debito_credito', colunaDeDebito: 'V', colunaDeCredito: 'V' } },
    ],
    ['valor dentro da descrição', 'Valor', { colunasDaDescricao: ['Histórico', 'Valor'] }],
    [
      'a mesma coluna duas vezes na descrição',
      'Histórico',
      { colunasDaDescricao: ['Histórico', 'Histórico'] },
    ],
    ['documento igual ao valor', 'Valor', { colunaDoDocumento: 'Valor' }],
    ['documento igual à data', 'Data', { colunaDoDocumento: 'Data' }],
  ])('recusa %s', (_caso, coluna, troca) => {
    expect(colunaEmConflito(com(troca))).toBe(coluna);
  });
});

it('o modelo genérico lê um arquivo com os nomes dele', () => {
  const texto = 'Data;Histórico;Valor\n10/12/2026;TARIFA;-12,90\n11/12/2026;PIX;1.500,00';
  expect(valores(lido(new LeitorCsv(BASE).ler(texto, CONTEXTO)))).toEqual([-1_290n, 150_000n]);
});
