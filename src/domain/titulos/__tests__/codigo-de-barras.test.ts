import { describe, expect, it } from 'vitest';
import { linhaDoCodigoDeBarras } from '../codigo-de-barras.js';
import { LinhaDigitavel } from '../linha-digitavel.js';
import { capturarRegra, data } from './apoio.js';
import { linhaBancaria, linhaDeArrecadacao } from './montar-linha.js';

const HOJE = data('2026-12-16');

/** Linha A do parecer (banco 001, R$ 1.500,00, vencimento 2027-01-15) e o código de barras dela. */
const A = '00191234546789012345767890123457116920000150000';
const CODIGO_A = '00191169200001500001234567890123456789012345';

/** Linha D do parecer (arrecadação, módulo 10, R$ 123,45) e o código de barras dela. */
const D = '826300000013234500580001000000000000000000123455';
const CODIGO_D = '82630000001234500580000000000000000000012345';

/** O código de barras de uma linha bancária de 47: banco + moeda, DV geral, fator + valor, livre. */
function codigoBancario(linha: string): string {
  const livre = `${linha.slice(4, 9)}${linha.slice(10, 20)}${linha.slice(21, 31)}`;
  return `${linha.slice(0, 4)}${linha.charAt(32)}${linha.slice(33)}${livre}`;
}

/** O código de barras de uma linha de arrecadação de 48: os 4 blocos sem o DV de cada um. */
function codigoDeArrecadacao(linha: string): string {
  return [0, 1, 2, 3].map((i) => linha.slice(i * 12, i * 12 + 11)).join('');
}

const recusa = (texto: string): unknown => capturarRegra(() => LinhaDigitavel.ler(texto, HOJE)).detalhes;

describe('linhaDoCodigoDeBarras (D59 a, P-33): bancário, 44 → 47', () => {
  it('o código de A vira a linha A e volta', () => {
    expect(codigoBancario(A)).toBe(CODIGO_A);
    expect(linhaDoCodigoDeBarras(CODIGO_A)).toBe(A);
  });

  it('linhas bancárias montadas (fator 0000, valor zero, outro banco) vão e voltam', () => {
    const linhas = [
      linhaBancaria(),
      linhaBancaria({ banco: '237', fator: '0000', valor: '0000000000' }),
      linhaBancaria({ banco: '341', fator: '9999', livre: '9876543210987654321098765' }),
    ];
    for (const linha of linhas) expect(linhaDoCodigoDeBarras(codigoBancario(linha))).toBe(linha);
  });

  it('a leitura do código dá o mesmo que a da linha', () => {
    const linha = LinhaDigitavel.ler(CODIGO_A, HOJE);
    expect([linha.digitos, linha.tipo, linha.banco, linha.valor?.paraDecimal()]).toEqual([
      A,
      'bancario',
      '001',
      '1500.00',
    ]);
    expect(linha.vencimento?.paraTexto()).toBe('2027-01-15');
  });

  it('DV geral errado no código → dv_geral (a conferência continua na leitura)', () => {
    const errado = `${CODIGO_A.slice(0, 4)}7${CODIGO_A.slice(5)}`;
    expect(recusa(errado)).toEqual({ motivo: 'dv_geral' });
  });

  it('moeda diferente de 9 no código → moeda', () => {
    expect(recusa(`${CODIGO_A.slice(0, 3)}0${CODIGO_A.slice(4)}`)).toEqual({ motivo: 'moeda' });
  });
});

describe('linhaDoCodigoDeBarras (D59 a, P-33): exemplo público do Banco do Brasil', () => {
  /** Exemplo independente (BB): R$ 1,00, fator 3737; não sai dos construtores deste projeto. */
  const CODIGO_BB = '00193373700000001000500940144816060680935031';
  const LINHA_BB = '00190500954014481606906809350314337370000000100';

  it('o código vira a linha publicada e a leitura dá banco 001 e valor 1,00', () => {
    expect(linhaDoCodigoDeBarras(CODIGO_BB)).toBe(LINHA_BB);
    const linha = LinhaDigitavel.ler(LINHA_BB, HOJE);
    expect([linha.tipo, linha.banco, linha.valor?.paraDecimal()]).toEqual(['bancario', '001', '1.00']);
    expect(LinhaDigitavel.ler(CODIGO_BB, HOJE).digitos).toBe(LINHA_BB);
  });
});

/**
 * Arrecadação com identificador 8 (módulo 11, valor efetivo), DVs calculados à mão. Pesos 2 a 9 da
 * direita para a esquerda, em ciclo; DV = 11 − resto; resto 0 ou 1 → 0 (resto 10 → DV 1).
 *
 * Código sem o DV geral (43): 848 + 00000010000 (R$ 100,00) + 28 zeros + 1. Da direita: o "1" final
 * peso 2; 28 zeros (pesos 3..9, 2..9, ...); o "1" do valor fica no índice 33 → peso 2 + 33 mód 8 = 3;
 * "8" índice 40 → peso 2; "4" índice 41 → peso 3; "8" índice 42 → peso 4.
 * Soma = 1×2 + 1×3 + 8×2 + 4×3 + 8×4 = 2 + 3 + 16 + 12 + 32 = 65; 65 mód 11 = 10 → DV geral = 1.
 * Código (44): 848 1 00000010000 00…0 1 = 84810000001 00000000000 00000000000 00000000001.
 * Bloco 1 "84810000001", da direita: 1×2, seis zeros, 1×9, 8×2, 4×3, 8×4 → 2 + 9 + 16 + 12 + 32 = 71;
 *   71 mód 11 = 5 → DV 11 − 5 = 6.
 * Blocos 2 e 3 só zeros: soma 0, resto 0 → DV 0.
 * Bloco 4 "00000000001": 1×2 = 2; resto 2 → DV 9.
 */
const CODIGO_MOD11 = '84810000001000000000000000000000000000000001';
const LINHA_MOD11 = '848100000016000000000000000000000000000000000019';

describe('linhaDoCodigoDeBarras (D59 a, P-33): arrecadação, 44 → 48', () => {
  it('identificador 8 com os DVs calculados à mão (módulo 11) → R$ 100,00', () => {
    expect(linhaDoCodigoDeBarras(CODIGO_MOD11)).toBe(LINHA_MOD11);
    const linha = LinhaDigitavel.ler(LINHA_MOD11, HOJE);
    expect([linha.tipo, linha.banco, linha.valor?.paraDecimal(), linha.vencimento]).toEqual([
      'arrecadacao',
      null,
      '100.00',
      null,
    ]);
  });

  it('o código de D vira a linha D', () => {
    expect(codigoDeArrecadacao(D)).toBe(CODIGO_D);
    expect(linhaDoCodigoDeBarras(CODIGO_D)).toBe(D);
  });

  it.each(['6', '7', '8', '9'])(
    'identificador %s: DVs dos blocos pela regra do 3º dígito',
    (identificador) => {
      const linha = linhaDeArrecadacao({ identificador });
      const convertida = linhaDoCodigoDeBarras(codigoDeArrecadacao(linha));
      expect([convertida.length, convertida]).toEqual([48, linha]);
      expect(LinhaDigitavel.ler(codigoDeArrecadacao(linha), HOJE).tipo).toBe('arrecadacao');
    },
  );

  it('DV geral errado no código → dv_geral', () => {
    const errado = codigoDeArrecadacao(linhaDeArrecadacao({ dvGeral: '0', valor: '00000012346' }));
    const certo = codigoDeArrecadacao(linhaDeArrecadacao({ valor: '00000012346' }));
    expect(errado).not.toBe(certo);
    expect(recusa(errado)).toEqual({ motivo: 'dv_geral' });
  });

  it('identificador inválido devolve os 44 crus e a leitura recusa com tamanho', () => {
    const codigo = `825${'0'.repeat(41)}`;
    expect(linhaDoCodigoDeBarras(codigo)).toBe(codigo);
    expect(recusa(codigo)).toEqual({ motivo: 'tamanho' });
  });
});

describe('LinhaDigitavel.digitosDe: forma canônica sempre com 47 ou 48', () => {
  it('código com separadores vira a linha', () => {
    expect(LinhaDigitavel.digitosDe(` ${CODIGO_A.slice(0, 20)}.${CODIGO_A.slice(20)}-`)).toBe(A);
  });

  it('idempotente na linha, no código e no texto que não é código', () => {
    for (const texto of [A, D, CODIGO_A, CODIGO_D, '123', `${CODIGO_A}0`, `${CODIGO_A.slice(0, 43)}X`]) {
      const uma = LinhaDigitavel.digitosDe(texto);
      expect(LinhaDigitavel.digitosDe(uma)).toBe(uma);
    }
  });

  it('só converte 44 dígitos: com letra, 43 ou 45 ficam como estão', () => {
    expect(LinhaDigitavel.digitosDe(`${CODIGO_A.slice(0, 43)}X`)).toBe(`${CODIGO_A.slice(0, 43)}X`);
    expect(LinhaDigitavel.digitosDe(CODIGO_A.slice(0, 43))).toBe(CODIGO_A.slice(0, 43));
    expect(LinhaDigitavel.digitosDe(`${CODIGO_A}1`)).toBe(`${CODIGO_A}1`);
  });
});
