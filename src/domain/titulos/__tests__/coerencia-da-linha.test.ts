import { describe, expect, it } from 'vitest';
import { divergenciasDaLinha, exigirLinhaCoerente } from '../coerencia-da-linha.js';
import { capturarRegra, centavos, data } from './apoio.js';

const PARCELA = { valor: centavos(150000), vencimento: data('2027-01-15') };

describe('Coerência da linha digitável com a parcela (D52 d)', () => {
  it('valor e vencimento iguais → sem divergência', () => {
    expect(divergenciasDaLinha({ valor: centavos(150000), vencimento: data('2027-01-15') }, PARCELA)).toEqual(
      [],
    );
  });

  it('linha sem valor e sem vencimento confere nada', () => {
    expect(divergenciasDaLinha({ valor: null, vencimento: null }, PARCELA)).toEqual([]);
  });

  it('arrecadação (sem vencimento) confere só o valor', () => {
    expect(divergenciasDaLinha({ valor: centavos(100), vencimento: null }, PARCELA)).toEqual(['valor']);
  });

  it('boleto com valor 0 (nulo) confere só o vencimento', () => {
    expect(divergenciasDaLinha({ valor: null, vencimento: data('2027-01-16') }, PARCELA)).toEqual([
      'vencimento',
    ]);
  });

  it('as duas divergem → 422 linha_digitavel_divergente com os valores lidos', () => {
    const erro = capturarRegra(() => {
      exigirLinhaCoerente({ valor: centavos(100), vencimento: data('2027-01-16') }, PARCELA);
    });
    expect([erro.codigo, erro.detalhes]).toEqual([
      'linha_digitavel_divergente',
      { campos: ['valor', 'vencimento'], valorDaLinha: '1.00', vencimentoDaLinha: '2027-01-16' },
    ]);
  });

  it('só o vencimento diverge → detalhes sem valorDaLinha', () => {
    const erro = capturarRegra(() => {
      exigirLinhaCoerente({ valor: centavos(150000), vencimento: data('2027-01-16') }, PARCELA);
    });
    expect(erro.detalhes).toEqual({ campos: ['vencimento'], vencimentoDaLinha: '2027-01-16' });
  });

  it('coerente não lança', () => {
    expect(() => {
      exigirLinhaCoerente({ valor: null, vencimento: null }, PARCELA);
    }).not.toThrow();
  });
});
