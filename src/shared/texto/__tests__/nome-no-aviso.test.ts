import { expect, it } from 'vitest';
import { nomeNoAviso } from '../nome-no-aviso.js';

it.each([
  ['Caixa obra', '"Caixa obra"'],
  [' Caixa\n"obra"\u200b ', `"Caixa 'obra'"`],
  ['x'.repeat(80), `"${'x'.repeat(80)}"`],
  ['x'.repeat(81), `"${'x'.repeat(79)}…"`],
])('%j vira %j', (nome, esperado) => {
  expect(nomeNoAviso(nome)).toBe(esperado);
});
