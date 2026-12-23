import { describe, expect, it } from 'vitest';
import { cortarTexto, numaLinhaSo } from '../nome-no-texto.js';

describe('numaLinhaSo', () => {
  it('controle, invisível e quebra viram um espaço; aspas duplas viram simples', () => {
    expect(numaLinhaSo(' Alçada\r\n\u202E "alta"\u2028“nova”\u0000 ')).toBe("Alçada 'alta' 'nova'");
  });

  it('só invisíveis: vazio', () => {
    expect(numaLinhaSo('\u200B\n')).toBe('');
  });
});

describe('cortarTexto', () => {
  it('até o máximo não muda; acima, reticências dentro do máximo e sem espaço antes delas', () => {
    expect(cortarTexto('abcd', 4)).toBe('abcd');
    expect(cortarTexto('abcde', 4)).toBe('abc…');
    expect(cortarTexto('ab cde', 4)).toBe('ab…');
  });

  it.each(['🇧🇷', '👍🏽', 'e\u0301'])('não parte o grafema %s', (grafema) => {
    expect(cortarTexto(grafema.repeat(5), 4)).toBe(`${grafema.repeat(3)}…`);
  });
});
