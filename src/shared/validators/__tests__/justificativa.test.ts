import { describe, expect, it } from 'vitest';
import { ErroRegra } from '../../errors/index.js';
import {
  cabeNoTetoDaJustificativa,
  contarCaracteres,
  exigirJustificativa,
  semControleNaJustificativa,
  TAMANHO_MINIMO_JUSTIFICATIVA,
} from '../justificativa.js';

function erroAoExigir(texto: string | undefined): ErroRegra {
  try {
    exigirJustificativa(texto);
  } catch (erro) {
    if (erro instanceof ErroRegra) return erro;
    throw erro;
  }
  throw new Error('deveria ter recusado a justificativa');
}

describe('exigirJustificativa', () => {
  it('o mínimo é 10 caracteres (decisão do usuário para toda a RN-17)', () => {
    expect(TAMANHO_MINIMO_JUSTIFICATIVA).toBe(10);
  });

  it.each([
    ['ausente', undefined],
    ['vazia', ''],
    ['só espaços', '            '],
    ['9 caracteres', 'a'.repeat(9)],
    ['9 caracteres com espaços em volta', `   ${'a'.repeat(9)}   `],
    ['só largura zero', '\u200B'.repeat(20)],
    ['9 caracteres completados com invisíveis', `${'a'.repeat(9)}\u200B\u200D\u2060\uFEFF\u200E`],
    ['só braille em branco', '\u2800'.repeat(20)],
    ['só preenchimento do coreano (U+3164)', '\u3164'.repeat(20)],
    ['só U+115F, U+1160 e U+FFA0', '\u115F\u1160\uFFA0'.repeat(10)],
    ['9 caracteres completados com os que parecem vazios', `${'a'.repeat(9)}\u2800\u3164\u115F\u1160\uFFA0`],
    ['9 caracteres e espaços presos entre eles e um vazio', `${'a'.repeat(9)}     \u2800`],
    ['5 letras com seletor de variação', 'a\uFE0F'.repeat(5)],
    ['5 emojis (10 unidades UTF-16, mas 5 caracteres)', '😀'.repeat(5)],
    ['9 letras acentuadas decompostas (18 code points antes da NFC)', 'e\u0301'.repeat(9)],
  ])('RN-17: recusa justificativa %s com 422 justificativa_obrigatoria', (_caso, texto) => {
    const erro = erroAoExigir(texto);
    expect(erro.status).toBe(422);
    expect(erro.codigo).toBe('justificativa_obrigatoria');
    expect(erro.detalhes).toEqual({ minimo: 10 });
  });

  it('RN-17: aceita 10 caracteres e devolve o texto aparado', () => {
    expect(exigirJustificativa('a'.repeat(10))).toBe('a'.repeat(10));
    expect(exigirJustificativa('  pagamento duplicado  ')).toBe('pagamento duplicado');
  });

  it('RN-17: devolve o texto normalizado (NFC), sem invisíveis e aparado', () => {
    expect(exigirJustificativa(' \u200BMotivo\u200D válido e\u0301 ')).toBe('Motivo válido é');
  });

  it('RN-17: com 10 visíveis, os que parecem vazios ficam no texto', () => {
    const texto = `${'가'.repeat(9)}\u3164나`;
    expect(exigirJustificativa(texto)).toBe(texto);
  });

  it('RN-17: aceita 10 emojis (10 caracteres, contados em code points)', () => {
    expect(exigirJustificativa('😀'.repeat(10))).toBe('😀'.repeat(10));
  });
});

describe('contarCaracteres', () => {
  it('conta code points: emoji fora do plano básico vale 1', () => {
    expect(contarCaracteres('😀😀')).toBe(2);
    expect(contarCaracteres('ação')).toBe(4);
  });
});

describe('semControleNaJustificativa', () => {
  it('aceita texto comum, \\n e \\r; recusa os demais controles e U+2028/U+2029', () => {
    expect(semControleNaJustificativa('linha 1\r\nlinha 2\nfim')).toBe(true);
    expect(semControleNaJustificativa('a\u0000b')).toBe(false);
    expect(semControleNaJustificativa('a\u0007b')).toBe(false);
    expect(semControleNaJustificativa('a\u2028b')).toBe(false);
    expect(semControleNaJustificativa('a\u2029b')).toBe(false);
  });
});

describe('cabeNoTetoDaJustificativa', () => {
  it('confere os 500 no texto como fica gravado (NFC, sem invisíveis, aparado)', () => {
    expect(cabeNoTetoDaJustificativa(`  ${'e\u0301'.repeat(500)}\u200B  `)).toBe(true);
    expect(cabeNoTetoDaJustificativa('a'.repeat(501))).toBe(false);
  });
});
