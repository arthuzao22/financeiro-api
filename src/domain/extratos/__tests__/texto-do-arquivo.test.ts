import { describe, expect, it } from 'vitest';
import { textoDoArquivo } from '../texto-do-arquivo.js';
import { CINCO_MB } from './apoio.js';

const ler = (...bytes: number[]): string => {
  const lido = textoDoArquivo(Uint8Array.from(bytes));
  return lido.tipo === 'texto' ? lido.texto : `recusado:${lido.codigo}`;
};
const utf8 = (texto: string): number[] => [...Buffer.from(texto, 'utf8')];
const latin1 = (texto: string): number[] => [...Buffer.from(texto, 'latin1')];

describe('bytes para texto (decisão 3)', () => {
  it('cenário 4: cabeçalho diz 1252, mas os bytes são UTF-8', () => {
    expect(ler(...utf8('CHARSET:1252\nMANUTENÇÃO'))).toBe('CHARSET:1252\nMANUTENÇÃO');
  });

  it('cenário 5: cabeçalho diz UTF-8, mas os bytes são windows-1252', () => {
    expect(ler(...latin1('ENCODING:UTF-8\nMANUTENÇÃO'))).toBe('ENCODING:UTF-8\nMANUTENÇÃO');
  });

  it('lê os 32 códigos em que o windows-1252 difere do latin1', () => {
    const codigos = Array.from({ length: 32 }, (_, indice) => 0x80 + indice);
    const esperado = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
    expect(ler(...codigos)).toBe(esperado);
  });

  it('tira o BOM e lê UTF-16 só com ele', () => {
    expect(ler(0xef, 0xbb, 0xbf, ...utf8('é'))).toBe('é');
    expect(ler(0xff, 0xfe, 0x41, 0, 0xe9, 0)).toBe('Aé');
    expect(ler(0xfe, 0xff, 0, 0x41, 0, 0xe9)).toBe('Aé');
    expect(ler(0x41, 0, 0xe9, 0)).toBe('recusado:codificacao_nao_suportada');
  });

  it('BOM de UTF-8 com bytes inválidos é recusado', () => {
    expect(ler(0xef, 0xbb, 0xbf, 0xc7, 0xc3)).toBe('recusado:codificacao_nao_suportada');
  });

  it('recusa PDF, planilha xlsx e arquivo acima de 5 MB', () => {
    expect(ler(...utf8('%PDF-1.7'))).toBe('recusado:formato_nao_reconhecido');
    expect(ler(...utf8('PK\u0003\u0004\0'))).toBe('recusado:formato_nao_reconhecido');
    expect(textoDoArquivo(new Uint8Array(CINCO_MB + 1))).toEqual({
      tipo: 'recusado',
      codigo: 'arquivo_grande_demais',
    });
  });

  it('deixa só \\n no fim das linhas', () => {
    expect(ler(...utf8('a\r\nb\rc\n'))).toBe('a\nb\nc\n');
  });
});
