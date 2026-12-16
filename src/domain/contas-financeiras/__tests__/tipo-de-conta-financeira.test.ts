import { describe, expect, it } from 'vitest';
import {
  dadosBancariosAceitos,
  ehTipoDeContaFinanceira,
  TIPOS_DE_CONTA_FINANCEIRA,
} from '../tipo-de-conta-financeira.js';

describe('tipo de conta financeira × trio bancário (D48 f)', () => {
  it('os quatro tipos do CHECK contas_financeiras_tipo_ck', () => {
    expect(TIPOS_DE_CONTA_FINANCEIRA).toEqual(['banco', 'caixa', 'gateway', 'aplicacao']);
  });

  it.each([
    ['banco', true, true],
    ['banco', false, false],
    ['caixa', true, false],
    ['caixa', false, true],
    ['gateway', true, true],
    ['gateway', false, true],
    ['aplicacao', true, true],
    ['aplicacao', false, true],
  ] as const)('%s com trio %s → %s', (tipo, temTrio, aceito) => {
    expect(dadosBancariosAceitos(tipo, temTrio)).toBe(aceito);
  });

  it('reconhece só os tipos da lista', () => {
    expect(ehTipoDeContaFinanceira('caixa')).toBe(true);
    expect(ehTipoDeContaFinanceira('Caixa')).toBe(false);
    expect(ehTipoDeContaFinanceira(undefined)).toBe(false);
  });
});
