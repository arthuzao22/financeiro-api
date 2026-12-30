import { expect, it } from 'vitest';
import type { AtorDaTransicao } from '../../estados/tipos.js';
import type { Permissao } from '../../permissoes/catalogo.js';
import { acoesDaLinha, situacaoDaLinha } from '../acoes-da-linha.js';

const atorCom = (...permissoes: readonly Permissao[]): AtorDaTransicao => ({
  usuarioId: 'u1',
  pode: (permissao: Permissao): boolean => permissoes.includes(permissao),
});

it.each([
  [false, false, 'pendente'],
  [false, true, 'conciliada'],
  [true, false, 'anulada'],
] as const)('anulada %s e conciliada %s: %s', (anulada, conciliada, esperada) => {
  expect(situacaoDaLinha({ anulada, conciliada })).toBe(esperada);
});

it('a pendente: conciliar com conciliacao.operar; criar_movimentacao pede também bancario.movimentar', () => {
  const as = (...permissoes: readonly Permissao[]): string[] =>
    acoesDaLinha('pendente', atorCom(...permissoes));
  expect(as('conciliacao.operar', 'bancario.movimentar')).toEqual(['conciliar', 'criar_movimentacao']);
  expect(as('conciliacao.operar')).toEqual(['conciliar']);
  expect(as('bancario.movimentar')).toEqual([]);
  expect(as()).toEqual([]);
});

it.each(['conciliada', 'anulada'] as const)('a %s não tem ação', (situacao) => {
  expect(acoesDaLinha(situacao, atorCom('conciliacao.operar', 'bancario.movimentar'))).toEqual([]);
});
