import { describe, expect, it } from 'vitest';
import { LinhaDigitavel } from '../linha-digitavel.js';
import { vencimentoDoFator } from '../fator-de-vencimento.js';
import { capturarRegra, data } from './apoio.js';
import { linhaBancaria, linhaDeArrecadacao, trocarDigito } from './montar-linha.js';

const HOJE = data('2026-12-16');
const PERTO_DA_VIRADA = data('2049-10-01');

const A = '00191234546789012345767890123457116920000150000';
const B = '23791234546789012345767890123457700000000000000';
const C = '34191234546789012345767890123457299990000010000';
const D = '826300000013234500580001000000000000000000123455';
const E = '838800000100000000810002000000000000000000123455';
const LIVRE = '1234567890123456789012345';

/** Confere a recusa e que nada da linha (nem a forma canônica) vaza no erro. */
function esperarRecusa(texto: string, motivo: string, hoje = HOJE): void {
  const erro = capturarRegra(() => LinhaDigitavel.ler(texto, hoje));
  expect([erro.codigo, erro.status, erro.detalhes]).toEqual(['linha_digitavel_invalida', 422, { motivo }]);
  const digitos = texto.replace(/\D/g, '');
  const serializado = [
    erro.message,
    String(erro),
    erro.stack ?? '',
    JSON.stringify(erro),
    JSON.stringify(erro.detalhes),
  ];
  for (const trecho of serializado) {
    if (texto.trim().length >= 20) expect(trecho).not.toContain(texto);
    if (digitos.length >= 20) expect(trecho).not.toContain(digitos.slice(4, 24));
  }
}

/** Posições em que trocar um dígito ainda produz uma linha aceita (deveria ser nenhuma). */
function posicoesAceitas(linha: string): number[] {
  return Array.from({ length: linha.length }, (_, i) => i).filter((posicao) => {
    try {
      LinhaDigitavel.ler(trocarDigito(linha, posicao), HOJE);
      return true;
    } catch {
      return false;
    }
  });
}

describe('Oráculo de teste: os construtores reproduzem as linhas A–E do parecer', () => {
  it('bancário A, B e C; arrecadação D e E', () => {
    expect(linhaBancaria({ banco: '001', fator: '1692', valor: '0000150000', livre: LIVRE })).toBe(A);
    expect(linhaBancaria({ banco: '237', fator: '0000', valor: '0000000000', livre: LIVRE })).toBe(B);
    expect(linhaBancaria({ banco: '341', fator: '9999', valor: '0000010000', livre: LIVRE })).toBe(C);
    expect(linhaDeArrecadacao()).toBe(D);
    expect(
      linhaDeArrecadacao({
        segmento: '3',
        identificador: '8',
        valor: '00000100000',
        resto: '00810000000000000000000012345',
      }),
    ).toBe(E);
  });
});

describe('LinhaDigitavel: forma canônica e separadores (D50 d)', () => {
  it.each([
    ['A formatada padrão', '00191.23454 67890.123457 67890.123457 1 16920000150000', A],
    [
      'A com tab, quebra de linha e espaços duplos',
      '00191.23454\t67890.123457\n67890.123457  1  16920000150000',
      A,
    ],
    ['A com hífens e pontos misturados', '00191-23454.67890-123457.67890.123457-1-16920000150000', A],
    ['A com espaço nas pontas', '  00191234546789012345767890123457116920000150000  ', A],
    ['D com pontos no lugar dos hífens', '82630000001.3 23450058000.1 00000000000.0 00000012345.5', D],
    ['D sem espaço, só hífens', '82630000001-3-23450058000-1-00000000000-0-00000012345-5', D],
    ['E', E, E],
  ])('%s → só dígitos', (_, texto, esperado) => {
    const linha = LinhaDigitavel.ler(texto, HOJE);
    expect(linha.digitos).toBe(esperado);
    expect(linha.toString()).toBe(esperado);
  });

  it('B e C mantêm banco, valor e vencimento do parecer', () => {
    const b = LinhaDigitavel.ler(B, HOJE);
    const c = LinhaDigitavel.ler(C, HOJE);
    expect([b.tipo, b.banco, b.valor, b.vencimento]).toEqual(['bancario', '237', null, null]);
    expect([c.banco, c.valor?.centavos, c.vencimento?.paraTexto()]).toEqual(['341', 10000n, '2025-02-21']);
  });
});

describe('LinhaDigitavel bancária: valor e banco', () => {
  it.each([
    ['0000000001', 1n],
    ['9999999999', 9_999_999_999n],
    ['0000150000', 150000n],
  ])('valor %s → %s centavos', (valor, esperado) => {
    expect(LinhaDigitavel.ler(linhaBancaria({ valor }), HOJE).valor?.centavos).toBe(esperado);
  });

  it('valor zero com fator → sem valor, com vencimento', () => {
    const linha = LinhaDigitavel.ler(linhaBancaria({ valor: '0000000000', fator: '1692' }), HOJE);
    expect([linha.valor, linha.vencimento?.paraTexto()]).toEqual([null, '2027-01-15']);
  });

  it('banco é o código COMPE dos 3 primeiros dígitos', () => {
    expect(LinhaDigitavel.ler(linhaBancaria({ banco: '104' }), HOJE).banco).toBe('104');
  });
});

describe('Fator de vencimento (D50 d): ciclo de 9000 dias mais próximo de hoje', () => {
  it.each([
    ['1000', '2025-02-22'],
    ['1001', '2025-02-23'],
    ['1692', '2027-01-15'],
    ['4000', '2033-05-11'],
    ['9999', '2025-02-21'],
  ])('hoje 2026-12-16: fator %s → %s (pela linha inteira)', (fator, esperado) => {
    expect(LinhaDigitavel.ler(linhaBancaria({ fator }), HOJE).vencimento?.paraTexto()).toBe(esperado);
  });

  it.each([
    ['1000', '2049-10-14'],
    ['1001', '2049-10-15'],
    ['1692', '2051-09-06'],
    ['4000', '2057-12-31'],
    ['5499', '2037-06-18'],
    ['5500', '2037-06-19'],
    ['9999', '2049-10-13'],
  ])('hoje 2049-10-01 (perto da virada): fator %s → %s', (fator, esperado) => {
    expect(vencimentoDoFator(fator, PERTO_DA_VIRADA)?.paraTexto()).toBe(esperado);
    expect(LinhaDigitavel.ler(linhaBancaria({ fator }), PERTO_DA_VIRADA).vencimento?.paraTexto()).toBe(
      esperado,
    );
  });

  it('empate exato (4500 dias para cada lado) → o ciclo anterior; um dia depois → o seguinte', () => {
    expect(vencimentoDoFator('1000', data('2037-06-19'))?.paraTexto()).toBe('2025-02-22');
    expect(vencimentoDoFator('1000', data('2037-06-20'))?.paraTexto()).toBe('2049-10-14');
  });

  it('hoje antes de 2000-07-03 usa o primeiro ciclo', () => {
    expect(vencimentoDoFator('1000', data('1999-01-01'))?.paraTexto()).toBe('2000-07-03');
  });

  it('0000 → sem vencimento nos dois "hoje"', () => {
    expect(LinhaDigitavel.ler(linhaBancaria({ fator: '0000' }), HOJE).vencimento).toBeNull();
    expect(LinhaDigitavel.ler(linhaBancaria({ fator: '0000' }), PERTO_DA_VIRADA).vencimento).toBeNull();
  });

  it.each(['0001', '0100', '0500', '0999'])(
    'fator %s com DVs corretos → recusa (fator_de_vencimento)',
    (fator) => {
      esperarRecusa(linhaBancaria({ fator }), 'fator_de_vencimento');
      esperarRecusa(linhaBancaria({ fator }), 'fator_de_vencimento', PERTO_DA_VIRADA);
    },
  );
});

describe('LinhaDigitavel de arrecadação: identificador de valor (D50 d)', () => {
  it.each([
    ['6 (mód. 10, valor efetivo)', '6', '00000012345', 12345n],
    ['7 (mód. 10, referência)', '7', '00000012345', null],
    ['8 (mód. 11, valor efetivo)', '8', '00000012345', 12345n],
    ['9 (mód. 11, referência)', '9', '00000012345', null],
    ['6 com valor zero', '6', '00000000000', null],
    ['8 com o maior valor', '8', '99999999999', 99_999_999_999n],
  ])('identificador %s', (...[, identificador, valor, esperado]) => {
    const linha = LinhaDigitavel.ler(linhaDeArrecadacao({ identificador, valor }), HOJE);
    expect([linha.tipo, linha.banco, linha.vencimento, linha.valor?.centavos ?? null]).toEqual([
      'arrecadacao',
      null,
      null,
      esperado,
    ]);
  });
});

describe('LinhaDigitavel: todas as recusas com o motivo, sem devolver a linha', () => {
  it.each([
    ['vazia', '', 'caracteres'],
    ['só separadores', ' .-. ', 'caracteres'],
    ['letra', `${A.slice(0, -1)}X`, 'caracteres'],
    ['barra', `${A.slice(0, 10)}/${A.slice(10)}`, 'caracteres'],
    ['sublinhado', `${A.slice(0, 10)}_${A.slice(10)}`, 'caracteres'],
    ['dígito de largura total', `${A.slice(0, -1)}０`, 'caracteres'],
    ['sinal de mais', `+${A}`, 'caracteres'],
    ['45 dígitos', A.slice(0, 45), 'tamanho'],
    ['43 dígitos', A.slice(0, 43), 'tamanho'],
    ['código de barras de arrecadação com identificador 5', `825${'0'.repeat(41)}`, 'tamanho'],
    ['46 dígitos', A.slice(1), 'tamanho'],
    ['49 dígitos', `${D}0`, 'tamanho'],
    ['1 dígito', '8', 'tamanho'],
    ['moeda 0 com DVs corretos', linhaBancaria({ moeda: '0' }), 'moeda'],
    ['DV do campo 1', trocarDigito(A, 9), 'dv_do_campo'],
    ['DV do campo 2', trocarDigito(A, 20), 'dv_do_campo'],
    ['DV do campo 3', trocarDigito(A, 31), 'dv_do_campo'],
    ['dado do campo 2', trocarDigito(A, 15), 'dv_do_campo'],
    ['DV geral bancário', trocarDigito(A, 32), 'dv_geral'],
    ['valor alterado (DV geral)', trocarDigito(C, 46), 'dv_geral'],
    ['fator alterado (DV geral)', trocarDigito(C, 33), 'dv_geral'],
    ['arrecadação sem o 8', linhaDeArrecadacao({ produto: '7' }), 'produto'],
    ['identificador 5', linhaDeArrecadacao({ identificador: '5' }), 'identificador_de_valor'],
    ['identificador 0', linhaDeArrecadacao({ identificador: '0' }), 'identificador_de_valor'],
    ['DV do bloco 1', trocarDigito(D, 11), 'dv_do_bloco'],
    ['DV do bloco 2', trocarDigito(D, 23), 'dv_do_bloco'],
    ['DV do bloco 3', trocarDigito(D, 35), 'dv_do_bloco'],
    ['DV do bloco 4', trocarDigito(D, 47), 'dv_do_bloco'],
    ['DV do bloco em mód. 11', trocarDigito(E, 23), 'dv_do_bloco'],
    ['DV geral da arrecadação mód. 10', linhaDeArrecadacao({ dvGeral: '4' }), 'dv_geral'],
    ['DV geral da arrecadação mód. 11', linhaDeArrecadacao({ identificador: '8', dvGeral: '9' }), 'dv_geral'],
  ])('%s → %s', (_, texto, motivo) => {
    esperarRecusa(texto, motivo);
  });

  it('propriedade: trocar qualquer um dos 47 dígitos de C é recusado', () => {
    const aceitas = posicoesAceitas(C);
    expect(aceitas).toEqual([]);
  });

  it('propriedade: trocar qualquer um dos 48 dígitos de D ou de E é recusado', () => {
    const aceitas = [D, E].flatMap((linha) => posicoesAceitas(linha));
    expect(aceitas).toEqual([]);
  });
});
