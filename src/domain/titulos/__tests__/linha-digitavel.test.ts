import { describe, expect, it } from 'vitest';
import { LinhaDigitavel } from '../linha-digitavel.js';
import { vencimentoDoFator } from '../fator-de-vencimento.js';
import { capturarRegra, data } from './apoio.js';

const HOJE = data('2026-12-16');
const ler = (texto: string): LinhaDigitavel => LinhaDigitavel.ler(texto, HOJE);

const A = '00191234546789012345767890123457116920000150000';
const D = '826300000013234500580001000000000000000000123455';

describe('LinhaDigitavel: bancário, 47 dígitos (D50 d)', () => {
  it('A: banco 001, 1500.00, vencimento 2027-01-15; formatada dá o mesmo', () => {
    for (const texto of [A, '00191.23454 67890.123457 67890.123457 1 16920000150000']) {
      const linha = ler(texto);
      expect(linha.digitos).toBe(A);
      expect([linha.tipo, linha.banco, linha.valor?.paraDecimal(), linha.vencimento?.paraTexto()]).toEqual([
        'bancario',
        '001',
        '1500.00',
        '2027-01-15',
      ]);
    }
  });

  it('B: fator 0000 e valor zero → sem vencimento e sem valor', () => {
    const linha = ler('23791234546789012345767890123457700000000000000');
    expect([linha.banco, linha.valor, linha.vencimento]).toEqual(['237', null, null]);
  });

  it('C: fator 9999 → 2025-02-21, valor 100.00', () => {
    const linha = ler('34191234546789012345767890123457299990000010000');
    expect([linha.banco, linha.valor?.paraDecimal(), linha.vencimento?.paraTexto()]).toEqual([
      '341',
      '100.00',
      '2025-02-21',
    ]);
  });
});

describe('LinhaDigitavel: arrecadação, 48 dígitos (D50 d)', () => {
  it('D: módulo 10, valor 123.45; formatada dá o mesmo', () => {
    for (const texto of [D, '82630000001-3 23450058000-1 00000000000-0 00000012345-5']) {
      const linha = ler(texto);
      expect([linha.digitos, linha.tipo, linha.banco, linha.valor?.paraDecimal(), linha.vencimento]).toEqual([
        D,
        'arrecadacao',
        null,
        '123.45',
        null,
      ]);
    }
  });

  it('E: módulo 11, valor 1000.00', () => {
    expect(ler('838800000100000000810002000000000000000000123455').valor?.paraDecimal()).toBe('1000.00');
  });
});

describe('LinhaDigitavel: recusas → linha_digitavel_invalida', () => {
  it.each([
    ['DV do campo 1', '00191234556789012345767890123457116920000150000'],
    ['DV geral', '00191234546789012345767890123457216920000150000'],
    ['campo 3 alterado', `${A.slice(0, -1)}1`],
    ['moeda diferente de 9', `0018${A.slice(4)}`],
    ['DV do 4º bloco', `${D.slice(0, -1)}6`],
    ['46 dígitos', A.slice(1)],
    ['49 dígitos', `${D}0`],
    ['letras', `${A.slice(0, -1)}X`],
    ['arrecadação com 3º dígito fora de 6 a 9', `825${D.slice(3)}`],
    ['arrecadação sem o 8 no início', `7${D.slice(1)}`],
  ])('%s', (_, texto) => {
    const erro = capturarRegra(() => ler(texto));
    expect(erro.codigo).toBe('linha_digitavel_invalida');
    expect(JSON.stringify(erro.detalhes)).not.toContain(texto);
  });
});

describe('Fator de vencimento (hoje 2026-12-16)', () => {
  it.each([
    ['1000', '2025-02-22'],
    ['1692', '2027-01-15'],
    ['4000', '2033-05-11'],
    ['9999', '2025-02-21'],
  ])('%s → %s', (fator, esperado) => {
    expect(vencimentoDoFator(fator, HOJE)?.paraTexto()).toBe(esperado);
  });

  it('0000 → nulo; 0001 a 0999 → recusa', () => {
    expect(vencimentoDoFator('0000', HOJE)).toBeNull();
    expect(capturarRegra(() => vencimentoDoFator('0999', HOJE)).codigo).toBe('linha_digitavel_invalida');
  });
});
