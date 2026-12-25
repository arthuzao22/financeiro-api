import { describe, expect, it } from 'vitest';
import {
  ehTipoDeAnexo,
  exigirEspacoParaAnexo,
  exigirEspacoParaComprovante,
  MAXIMO_DE_ANEXOS_DO_TITULO,
  TIPOS_DE_ANEXO,
} from '../anexos-do-titulo.js';
import { capturarRegra } from './apoio.js';

describe('D58: anexos do título', () => {
  it('tipos na ordem do CHECK titulo_anexos_tipo_ck', () => {
    expect(TIPOS_DE_ANEXO).toEqual(['nf', 'boleto', 'comprovante', 'outro']);
  });

  it.each([
    ['nf', true],
    ['outro', true],
    ['NF', false],
    ['', false],
  ])('ehTipoDeAnexo(%j) → %s', (valor, esperado) => {
    expect(ehTipoDeAnexo(valor)).toBe(esperado);
  });

  it('teto de 50 anexos ativos', () => {
    expect(MAXIMO_DE_ANEXOS_DO_TITULO).toBe(50);
  });

  it('0 e 49 ativos: cabe mais um', () => {
    expect(() => {
      exigirEspacoParaAnexo(0);
    }).not.toThrow();
    expect(() => {
      exigirEspacoParaAnexo(49);
    }).not.toThrow();
  });

  it('50 ativos → 422 titulo_com_anexos_demais com limite e total', () => {
    const erro = capturarRegra(() => {
      exigirEspacoParaAnexo(50);
    });
    expect(erro.codigo).toBe('titulo_com_anexos_demais');
    expect(erro.detalhes).toEqual({ limite: 50, total: 51 });
  });

  it('D78 e: 4 comprovantes na baixa, cabe mais um; 5 → 422 com limite e total', () => {
    expect(() => {
      exigirEspacoParaComprovante(4);
    }).not.toThrow();
    const erro = capturarRegra(() => {
      exigirEspacoParaComprovante(5);
    });
    expect([erro.codigo, erro.detalhes]).toEqual(['baixa_com_comprovantes_demais', { limite: 5, total: 6 }]);
  });
});
